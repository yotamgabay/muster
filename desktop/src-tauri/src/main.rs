#![cfg_attr(windows, windows_subsystem = "windows")]

// A thin shell: it opens Troop in its own window and starts the existing launcher (launcher.mjs) hidden.
// The server, the data and the in-app updates stay as they are.

use std::fs;
use std::io::{Read, Write};
use std::net::{SocketAddr, TcpStream};
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::{Duration, Instant};

use tauri::menu::{CheckMenuItem, Menu, MenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::webview::{DownloadEvent, NewWindowResponse};
use tauri::{AppHandle, Manager, RunEvent, Url, WebviewUrl, WebviewWindow, WebviewWindowBuilder, WindowEvent};
use tauri_plugin_autostart::{MacosLauncher, ManagerExt};

#[cfg(windows)]
use std::os::windows::process::CommandExt;
#[cfg(target_os = "linux")]
use std::os::unix::process::CommandExt;

const PORT: u16 = 4747;
const TROOP_URL: &str = "http://127.0.0.1:4747";
const WINDOW: &str = "main";
const NOT_MUSTER: &str = "Put this program in the muster folder.";
const NOT_STARTED: &str = "Troop could not start. Run start.sh / start.cmd to see why.";
const IN_USE: &str = "Port 4747 is in use.";
const STOPPED: &str = "Troop stopped.";
const STOPPED_OWN: &str = "Troop stopped. Quit and start it again.";
#[cfg(windows)]
const SPLASH_URL: &str = "http://tauri.localhost/index.html";
#[cfg(not(windows))]
const SPLASH_URL: &str = "tauri://localhost/index.html";
#[cfg(windows)]
const CREATE_NO_WINDOW: u32 = 0x0800_0000;
#[cfg(windows)]
const BROWSER_ARGS: &str = "--disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection \
     --disable-background-timer-throttling --disable-renderer-backgrounding";

/// The server this shell started, if it started one (none when it attached to a Troop already running).
#[derive(Default)]
struct Shared {
    child: Mutex<Option<Child>>,
    quitting: AtomicBool,
}

#[derive(PartialEq)]
enum Port {
    Free,
    Troop,
    Other,
}

fn main() {
    tauri::Builder::default()
        // Managed here, not in setup: a second copy can call show() or quit() before setup has run.
        .manage(Arc::new(Shared::default()))
        .plugin(tauri_plugin_single_instance::init(|app, args, _cwd| {
            if args.iter().any(|arg| arg == "--quit") {
                quit(app);
            } else {
                show(app);
            }
        }))
        .plugin(tauri_plugin_autostart::init(MacosLauncher::LaunchAgent, Some(vec!["--hidden"])))
        .setup(|app| {
            // No copy is running (the single-instance plugin would have passed --quit on), so there is nothing to quit.
            if std::env::args().any(|arg| arg == "--quit") {
                std::process::exit(0);
            }
            let hidden = std::env::args().any(|arg| arg == "--hidden");
            let shared = app.state::<Arc<Shared>>().inner().clone();
            let window = build_window(app.handle(), hidden)?;
            guard_close(&window);
            #[cfg(target_os = "linux")]
            allow_microphone(&window);
            add_tray(app.handle())?;
            start(app.handle().clone(), shared);
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("error while building Troop")
        .run(|app, event| {
            if let RunEvent::Exit = event {
                shut_down(&app.state::<Arc<Shared>>());
            }
        });
}

fn root_dir() -> PathBuf {
    if let Some(dir) = std::env::var_os("TROOP_ROOT") {
        return PathBuf::from(dir);
    }
    std::env::current_exe()
        .ok()
        .and_then(|exe| exe.parent().map(Path::to_path_buf))
        .unwrap_or_default()
}

fn start(app: AppHandle, shared: Arc<Shared>) {
    let root = root_dir();
    if !root.join("current.json").is_file() || !root.join("launcher.mjs").is_file() {
        return show_problem(&app, NOT_MUSTER);
    }
    match probe() {
        // Troop already runs (for example from start.cmd): attach to it and never own it.
        Port::Troop => {}
        Port::Other => return show_problem(&app, IN_USE),
        Port::Free => match spawn_server(&root) {
            Ok(child) => *shared.child.lock().unwrap_or_else(|e| e.into_inner()) = Some(child),
            Err(message) => return show_problem(&app, message),
        },
    }
    follow(app, shared);
}

/// Asks what holds the port: Troop answers /api/version with its build number.
fn probe() -> Port {
    let addr = SocketAddr::from(([127, 0, 0, 1], PORT));
    let Ok(mut stream) = TcpStream::connect_timeout(&addr, Duration::from_millis(500)) else {
        return Port::Free;
    };
    let _ = stream.set_read_timeout(Some(Duration::from_secs(2)));
    let _ = stream.set_write_timeout(Some(Duration::from_secs(2)));
    let request = format!("GET /api/version HTTP/1.1\r\nHost: 127.0.0.1:{PORT}\r\nConnection: close\r\n\r\n");
    if stream.write_all(request.as_bytes()).is_err() {
        return Port::Other;
    }
    let mut reply = Vec::new();
    let _ = stream.read_to_end(&mut reply);
    if String::from_utf8_lossy(&reply).contains("\"build\"") {
        Port::Troop
    } else {
        Port::Other
    }
}

/// Starts the lowest version folder with its node, as start.sh and start.cmd do.
fn spawn_server(root: &Path) -> Result<Child, &'static str> {
    let folder = fs::read_dir(root.join("versions"))
        .map_err(|_| NOT_STARTED)?
        .filter_map(|entry| entry.ok().map(|entry| entry.path()))
        .filter(|path| path.is_dir())
        .min()
        .ok_or(NOT_STARTED)?;
    let node = folder.join(if cfg!(windows) { "node.exe" } else { "node" });
    let mut command = Command::new(node);
    command
        .arg("launcher.mjs")
        .current_dir(root)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null());
    #[cfg(windows)]
    command.creation_flags(CREATE_NO_WINDOW);
    #[cfg(target_os = "linux")]
    command.process_group(0);
    command.spawn().map_err(|_| NOT_STARTED)
}

/// Shows Troop once it answers, then keeps watching. The splash says so if the server stops.
fn follow(app: AppHandle, shared: Arc<Shared>) {
    thread::spawn(move || {
        let mut up = false;
        let mut on_troop = false;
        let mut told = false;
        let mut free_since: Option<Instant> = None;
        let mut other = false;
        loop {
            if shared.quitting.load(Ordering::SeqCst) {
                return;
            }
            let port = probe();
            if port == Port::Troop {
                up = true;
                told = false;
                free_since = None;
                if !on_troop {
                    navigate(&app, TROOP_URL);
                    on_troop = true;
                }
            }
            let (owned, exited) = {
                let Ok(mut guard) = shared.child.lock() else { return };
                match guard.as_mut() {
                    Some(child) => (true, !matches!(child.try_wait(), Ok(None))),
                    None => (false, false),
                }
            };
            other |= exited && port == Port::Troop;
            if owned && !other {
                // Our own server: only its exit counts. An in-app update frees the port but keeps the launcher alive. If another Troop answers after ours exited, watch it as one we did not start.
                if exited && (!up || port == Port::Free) {
                    if shared.quitting.load(Ordering::SeqCst) {
                        return;
                    }
                    if up {
                        navigate(&app, SPLASH_URL);
                        show_problem(&app, STOPPED_OWN);
                    } else {
                        show_problem(&app, NOT_STARTED);
                    }
                    return;
                }
            } else if port == Port::Free {
                // Attached to a Troop we did not start: about 10 s with nothing answering counts as stopped.
                let since = *free_since.get_or_insert_with(Instant::now);
                if !told && since.elapsed() >= Duration::from_secs(10) {
                    if shared.quitting.load(Ordering::SeqCst) {
                        return;
                    }
                    if on_troop {
                        navigate(&app, SPLASH_URL);
                        on_troop = false;
                    }
                    show_problem(&app, STOPPED);
                    told = true;
                }
            } else {
                free_since = None;
            }
            thread::sleep(if up { Duration::from_secs(2) } else { Duration::from_millis(300) });
        }
    });
}

/// Opens a page of Troop's window, if the window is there.
fn navigate(app: &AppHandle, url: &str) {
    if let (Some(window), Ok(url)) = (app.get_webview_window(WINDOW), Url::parse(url)) {
        let _ = window.navigate(url);
    }
}

/// Fills the splash's #problem line. Waits a moment so the splash has loaded.
fn show_problem(app: &AppHandle, message: &'static str) {
    let app = app.clone();
    thread::spawn(move || {
        thread::sleep(Duration::from_millis(1500));
        if let Some(window) = app.get_webview_window(WINDOW) {
            let _ = window.eval(&format!("document.getElementById('problem').textContent = '{message}';"));
        }
    });
}

/// Stops the server and everything it started: SIGTERM to its process group, then SIGKILL after 6 s.
fn shut_down(shared: &Shared) {
    shared.quitting.store(true, Ordering::SeqCst);
    let taken = shared.child.lock().unwrap_or_else(|e| e.into_inner()).take();
    let Some(mut child) = taken else { return };
    let pid = child.id();
    signal_tree(pid, false);
    let deadline = Instant::now() + Duration::from_secs(6);
    while Instant::now() < deadline && !matches!(child.try_wait(), Ok(Some(_))) {
        thread::sleep(Duration::from_millis(100));
    }
    signal_tree(pid, true);
    let _ = child.wait();
}

#[cfg(target_os = "linux")]
fn signal_tree(pid: u32, hard: bool) {
    let signal = if hard { libc::SIGKILL } else { libc::SIGTERM };
    // The server leads its own process group (see spawn_server), so this also reaches its transcription worker.
    unsafe { libc::kill(-(pid as i32), signal) };
}

#[cfg(windows)]
fn signal_tree(pid: u32, _hard: bool) {
    let pid = pid.to_string();
    let _ = Command::new("taskkill")
        .args(["/T", "/F", "/PID", pid.as_str()])
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .creation_flags(CREATE_NO_WINDOW)
        .status();
}

/// Hides the window at once, then stops the server off the event loop so the hide is drawn.
fn quit(app: &AppHandle) {
    let shared = app.state::<Arc<Shared>>().inner().clone();
    // A second Quit must not exit while the first is still stopping the server.
    if shared.quitting.swap(true, Ordering::SeqCst) {
        return;
    }
    if let Some(window) = app.get_webview_window(WINDOW) {
        let _ = window.hide();
    }
    let app = app.clone();
    thread::spawn(move || {
        shut_down(&shared);
        app.exit(0);
    });
}

fn show(app: &AppHandle) {
    // Once Quit is chosen, nothing brings the window back while the server stops.
    if app.state::<Arc<Shared>>().quitting.load(Ordering::SeqCst) {
        return;
    }
    if let Some(window) = app.get_webview_window(WINDOW) {
        let _ = window.show();
        let _ = window.unminimize();
        let _ = window.set_focus();
    }
}

/// Closing the window hides it; Troop keeps running in the tray.
fn guard_close(window: &WebviewWindow) {
    let handle = window.clone();
    window.on_window_event(move |event| {
        if let WindowEvent::CloseRequested { api, .. } = event {
            api.prevent_close();
            let _ = handle.hide();
        }
    });
}

fn build_window(app: &AppHandle, hidden: bool) -> tauri::Result<WebviewWindow> {
    let download_app = app.clone();
    let builder = WebviewWindowBuilder::new(app, WINDOW, WebviewUrl::App("index.html".into()))
        .title("Troop")
        .inner_size(1280.0, 800.0)
        .visible(!hidden)
        .on_navigation(allow_navigation)
        .on_new_window(|url, _features| {
            open_outside(&url);
            NewWindowResponse::Deny
        })
        .on_download(move |_webview, event| pick_download(&download_app, event));
    #[cfg(windows)]
    let builder = builder.additional_browser_args(BROWSER_ARGS);
    builder.build()
}

/// Troop's own pages stay in the window. Other web addresses open in the browser: Google sign-in refuses webviews.
fn allow_navigation(url: &Url) -> bool {
    match url.scheme() {
        "http" | "https" => {
            if matches!(url.host_str(), Some("127.0.0.1" | "localhost" | "tauri.localhost")) {
                true
            } else {
                open_outside(url);
                false
            }
        }
        // tauri:// is the splash; the rest (about:blank and the like) is not a web page.
        _ => true,
    }
}

fn open_outside(url: &Url) {
    if matches!(url.scheme(), "http" | "https") {
        let _ = open::that_detached(url.as_str());
    }
}

/// Saves into the Downloads folder under the suggested name, never over an existing file.
fn pick_download(app: &AppHandle, event: DownloadEvent<'_>) -> bool {
    if let DownloadEvent::Requested { destination, .. } = event {
        if let Ok(folder) = app.path().download_dir() {
            let name = destination
                .file_name()
                .map(PathBuf::from)
                .unwrap_or_else(|| PathBuf::from("download"));
            *destination = unused_name(&folder, &name);
        }
    }
    true
}

fn unused_name(folder: &Path, name: &Path) -> PathBuf {
    let stem = name.file_stem().map(|s| s.to_string_lossy().into_owned()).unwrap_or_default();
    let ext = name.extension().map(|e| format!(".{}", e.to_string_lossy())).unwrap_or_default();
    let mut candidate = folder.join(name);
    let mut n = 2;
    while candidate.exists() {
        candidate = folder.join(format!("{stem} ({n}){ext}"));
        n += 1;
    }
    candidate
}

/// Linux: the system webview asks for the microphone only for Troop's own page. WebView2 on Windows keeps its prompt.
#[cfg(target_os = "linux")]
fn allow_microphone(window: &WebviewWindow) {
    let _ = window.with_webview(|webview| {
        use webkit2gtk::glib::prelude::ObjectExt;
        use webkit2gtk::{PermissionRequestExt, SettingsExt, UserMediaPermissionRequest, WebViewExt};
        let view = webview.inner();
        if let Some(settings) = view.settings() {
            settings.set_enable_media_stream(true);
            settings.set_enable_webaudio(true);
        }
        view.connect_permission_request(|view, request| {
            let microphone = request.is::<UserMediaPermissionRequest>();
            let own_page = view.uri().is_some_and(|uri| uri.starts_with(TROOP_URL));
            if microphone && own_page {
                request.allow();
            } else {
                request.deny();
            }
            true
        });
    });
}

fn add_tray(app: &AppHandle) -> Result<(), Box<dyn std::error::Error>> {
    let open = MenuItem::with_id(app, "open", "Open Troop", true, None::<&str>)?;
    let on = app.autolaunch().is_enabled().unwrap_or(false);
    let autostart = CheckMenuItem::with_id(app, "autostart", "Start with computer", true, on, None::<&str>)?;
    // Not named `quit`: that would hide the function the menu handler below calls.
    let quit_item = MenuItem::with_id(app, "quit", "Quit", true, None::<&str>)?;
    let menu = Menu::with_items(app, &[&open, &autostart, &quit_item])?;
    let icon = app.default_window_icon().cloned().ok_or("no window icon")?;
    let tick = autostart.clone();
    TrayIconBuilder::new()
        .icon(icon)
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_menu_event(move |app, event| {
            let id: &str = event.id().as_ref();
            match id {
                "open" => show(app),
                "autostart" => toggle_autostart(app, &tick),
                "quit" => quit(app),
                _ => {}
            }
        })
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            } = event
            {
                show(tray.app_handle());
            }
        })
        .build(app)?;
    Ok(())
}

fn toggle_autostart(app: &AppHandle, tick: &CheckMenuItem<tauri::Wry>) {
    let autostart = app.autolaunch();
    let _ = if autostart.is_enabled().unwrap_or(false) {
        autostart.disable()
    } else {
        autostart.enable()
    };
    let _ = tick.set_checked(autostart.is_enabled().unwrap_or(false));
}

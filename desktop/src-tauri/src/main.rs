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
use tauri_plugin_dialog::{DialogExt, MessageDialogButtons, MessageDialogResult};

#[cfg(windows)]
use std::os::windows::process::CommandExt;
#[cfg(target_os = "linux")]
use std::os::unix::process::CommandExt;

const PORT: u16 = 4747;
const TROOP_URL: &str = "http://127.0.0.1:4747";
const WINDOW: &str = "main";
// These go into a single-quoted script (see show_problem): no apostrophes.
const NOT_MUSTER: &str = "Troop files are missing. Download Troop and install it again.";
const NOT_STARTED: &str = "Troop could not start. Quit it and open it again. If this repeats, install it again.";
const NOT_SET_UP: &str = "Troop could not be set up. Free some disk space, then open it again.";
const COPY: &str = "Copy";
const OTHER: &str = "Other";
const CHOOSE: &str = "Choose folder";
const FRESH: &str = "Start fresh";
const LATER: &str = "Not now";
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
        // Used from Rust only, for the question about old data and its folder picker: the webview gets no IPC.
        .plugin(tauri_plugin_dialog::init())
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
            // Off the main loop: setting up can take a while, and the dialogs must not block it.
            let handle = app.handle().clone();
            thread::spawn(move || start(handle, shared, hidden));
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

/// The folder Troop runs from, and who keeps it.
#[derive(PartialEq)]
enum Root {
    /// Named by TROOP_ROOT.
    Given(PathBuf),
    /// The muster folder this program was put in (the older setup). It is used as it is.
    Beside(PathBuf),
    /// The per-user folder of the single download, outside the install folder so that uninstalling keeps the data.
    Managed(PathBuf),
}

fn root_dir(app: &AppHandle) -> Root {
    if let Some(dir) = std::env::var_os("TROOP_ROOT") {
        return Root::Given(PathBuf::from(dir));
    }
    let beside = std::env::current_exe()
        .ok()
        .and_then(|exe| exe.parent().map(Path::to_path_buf))
        .unwrap_or_default();
    if beside.join("current.json").is_file() && beside.join("launcher.mjs").is_file() {
        return Root::Beside(beside);
    }
    let local = app.path().local_data_dir().unwrap_or_default();
    Root::Managed(local.join("TroopData").join("muster"))
}

fn start(app: AppHandle, shared: Arc<Shared>, hidden: bool) {
    let kind = root_dir(&app);
    let root = match &kind {
        Root::Given(root) | Root::Beside(root) | Root::Managed(root) => root.clone(),
    };
    let mut port = probe();
    // Troop already runs (for example from start.cmd): attach to it, and set nothing up under its feet.
    if port == Port::Free {
        let mut set_up = true;
        if !matches!(kind, Root::Beside(_)) {
            set_up = set_up_root(&app, &root).is_ok();
        }
        if !root.join("current.json").is_file() || !root.join("launcher.mjs").is_file() {
            return show_problem(&app, if set_up { NOT_MUSTER } else { NOT_SET_UP });
        }
        if matches!(kind, Root::Managed(_))
            && !hidden
            && !root.join(".data-chosen").exists()
            && !root.join("data").join("muster.db").exists()
        {
            choose_data(&app, &root);
        }
        // The questions can stay open for a long time.
        port = probe();
    }
    match port {
        // Never owned.
        Port::Troop => {}
        Port::Other => return show_problem(&app, IN_USE),
        Port::Free => {
            // Under the lock, so that a Quit cannot slip in between and leave the server running.
            let mut child = shared.child.lock().unwrap_or_else(|e| e.into_inner());
            if shared.quitting.load(Ordering::SeqCst) {
                return;
            }
            match spawn_server(&root) {
                Ok(started) => *child = Some(started),
                Err(message) => return show_problem(&app, message),
            }
        }
    }
    follow(app, shared);
}

/// Unpacks the release that came with this program into `root`, once for each build. Without one (a plain
/// `cargo build`) there is nothing to do. setup.mjs decides what the folder takes from it.
fn set_up_root(app: &AppHandle, root: &Path) -> Result<(), ()> {
    let Ok(resources) = app.path().resource_dir() else { return Ok(()) };
    let Ok(build) = fs::read_to_string(resources.join("build-number")) else { return Ok(()) };
    let marker = root.join(".payload");
    if fs::read_to_string(&marker).is_ok_and(|done| done.trim() == build.trim()) {
        return Ok(());
    }
    // A version still waiting for its first start makes seed leave the folder alone: ask again next time.
    let waiting = fs::read_to_string(root.join("current.json")).is_ok_and(|text| text.contains("\"pending\""));
    let unpack = root.join(".unpack");
    let _ = fs::remove_dir_all(&unpack);
    let done = unpack_and_seed(&resources.join("muster.tar.gz"), &unpack, root);
    let _ = fs::remove_dir_all(&unpack);
    done?;
    if !waiting {
        let _ = fs::write(marker, build.trim());
    }
    Ok(())
}

fn unpack_and_seed(archive: &Path, unpack: &Path, root: &Path) -> Result<(), ()> {
    fs::create_dir_all(unpack).map_err(|_| ())?;
    #[cfg(windows)]
    let tar = PathBuf::from(std::env::var_os("SystemRoot").unwrap_or_else(|| "C:\\Windows".into()))
        .join("System32")
        .join("tar.exe");
    #[cfg(not(windows))]
    let tar = PathBuf::from("tar");
    let status = command(tar).arg("-xzf").arg(archive).current_dir(unpack).status().map_err(|_| ())?;
    if !status.success() {
        return Err(());
    }
    let muster = unpack.join("muster");
    let status = command(node_in(&muster).ok_or(())?)
        .arg(muster.join("setup.mjs"))
        .arg("seed")
        .arg(&muster)
        .arg(root)
        .status()
        .map_err(|_| ())?;
    if status.success() {
        Ok(())
    } else {
        Err(())
    }
}

/// Asks, once, whether to bring the data of an older Troop along. Closing a question writes nothing, so it is asked
/// again at a later start.
fn choose_data(app: &AppHandle, root: &Path) {
    let mut offer = find_old_data(app, root);
    let mut error = String::new();
    loop {
        let chosen = if let Some(path) = offer.clone() {
            let text = format!("{error}Copy your Troop data from {}?", path.display());
            match ask(app, text, COPY, OTHER) {
                Some(true) => path,
                Some(false) => {
                    offer = None;
                    error.clear();
                    continue;
                }
                None => return,
            }
        } else {
            match ask(app, format!("{error}Used Troop from a folder before?"), CHOOSE, FRESH) {
                Some(true) => {
                    let picked = app.dialog().file().blocking_pick_folder();
                    match picked.and_then(|folder| folder.into_path().ok()) {
                        Some(path) => path,
                        None => continue,
                    }
                }
                Some(false) => return mark_chosen(root),
                None => return,
            }
        };
        // An old Troop started meanwhile may be writing to the data.
        if probe() != Port::Free {
            error = "Quit the old Troop first.\n\n".into();
            continue;
        }
        match copy_data(&chosen, root) {
            Ok(()) => return mark_chosen(root),
            Err(message) => error = format!("{message}\n\n"),
        }
    }
}

fn mark_chosen(root: &Path) {
    let _ = fs::write(root.join(".data-chosen"), "");
}

/// A question with two answers: true for `yes`, false for `no`, and None when it is closed or put off.
fn ask(app: &AppHandle, text: String, yes: &str, no: &str) -> Option<bool> {
    let buttons = MessageDialogButtons::YesNoCancelCustom(yes.into(), no.into(), LATER.into());
    match app.dialog().message(text).title("Troop").buttons(buttons).blocking_show_with_result() {
        MessageDialogResult::Yes => Some(true),
        MessageDialogResult::No => Some(false),
        MessageDialogResult::Custom(label) if label == yes => Some(true),
        MessageDialogResult::Custom(label) if label == no => Some(false),
        _ => None,
    }
}

/// The newest old install that setup.mjs finds under the home folder.
fn find_old_data(app: &AppHandle, root: &Path) -> Option<PathBuf> {
    let home = app.path().home_dir().ok()?;
    let out = command(node_in(root)?)
        .arg(root.join("setup.mjs"))
        .arg("find")
        .arg(home)
        .output()
        .ok()?;
    String::from_utf8_lossy(&out.stdout).lines().find(|line| !line.is_empty()).map(PathBuf::from)
}

fn copy_data(chosen: &Path, root: &Path) -> Result<(), String> {
    let failed = || "The copy failed.".to_string();
    let out = command(node_in(root).ok_or_else(failed)?)
        .arg(root.join("setup.mjs"))
        .arg("copy")
        .arg(chosen)
        .arg(root)
        .output()
        .map_err(|_| failed())?;
    if out.status.success() {
        return Ok(());
    }
    let said = String::from_utf8_lossy(&out.stderr);
    Err(said.lines().find_map(|line| line.strip_prefix("Troop setup failed: ")).map_or_else(failed, str::to_string))
}

/// The node of the lowest version folder under `root`, as start.sh and start.cmd pick it.
fn node_in(root: &Path) -> Option<PathBuf> {
    let folder = fs::read_dir(root.join("versions"))
        .ok()?
        .filter_map(|entry| entry.ok().map(|entry| entry.path()))
        .filter(|path| path.is_dir())
        .min()?;
    Some(folder.join(if cfg!(windows) { "node.exe" } else { "node" }))
}

/// A child program: without a console window on Windows, and without the AppImage in its environment on Linux.
fn command(program: PathBuf) -> Command {
    let mut command = Command::new(program);
    #[cfg(windows)]
    command.creation_flags(CREATE_NO_WINDOW);
    #[cfg(target_os = "linux")]
    leave_appimage(&mut command);
    command
}

/// An AppImage points libraries and GTK at its own files. Other programs (node, tar, gh, xdg-open) must not get that.
#[cfg(target_os = "linux")]
fn leave_appimage(command: &mut Command) {
    let Ok(appdir) = std::env::var("APPDIR") else { return };
    if appdir.is_empty() {
        return;
    }
    for (key, value) in std::env::vars_os() {
        let (Some(key), Some(value)) = (key.to_str(), value.to_str()) else { continue };
        if matches!(key, "LD_LIBRARY_PATH" | "PATH" | "XDG_DATA_DIRS") {
            let kept: Vec<&str> = value
                .split(':')
                .filter(|part| !part.is_empty() && !part.starts_with(appdir.as_str()))
                .collect();
            if kept.is_empty() {
                command.env_remove(key);
            } else {
                command.env(key, kept.join(":"));
            }
        } else if ["GTK_", "GIO_", "GDK_", "GSETTINGS_"].iter().any(|prefix| key.starts_with(prefix)) && value.contains(appdir.as_str()) {
            command.env_remove(key);
        }
    }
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
    let mut command = command(node_in(root).ok_or(NOT_STARTED)?);
    command
        .arg("launcher.mjs")
        .current_dir(root)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null());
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
        #[cfg(not(target_os = "linux"))]
        let _ = open::that_detached(url.as_str());
        #[cfg(target_os = "linux")]
        for mut opener in open::commands(url.as_str()) {
            leave_appimage(&mut opener);
            opener.stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null()).process_group(0);
            if let Ok(mut child) = opener.spawn() {
                thread::spawn(move || child.wait());
                break;
            }
        }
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

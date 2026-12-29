import { spawn } from "node:child_process";
import { type Net, SyncError } from "./http";

const MAX_BYTES = 32 * 1024 * 1024;

/**
 * Sends one GraphQL request through the GitHub CLI, shaped like fetch so that retries and error
 * mapping in request() apply. gh brings the computer's own login, certificates and proxy; the token
 * is never read here. gh's stderr is only inspected, never shown.
 */
export function ghFetch(host: string): Net["fetch"] {
  return ghSend(host, () => ["graphql"]);
}

/** The same for a REST address under /repos/: `gh api <path> --method X`. */
export function ghRest(host: string): Net["fetch"] {
  return ghSend(host, (url, init) => {
    const { pathname, search } = new URL(url);
    return [pathname.slice(pathname.indexOf("/repos/") + 1) + search, "--method", init.method ?? "GET"];
  });
}

function ghSend(host: string, target: (url: string, init: RequestInit) => string[]): Net["fetch"] {
  return ((url: unknown, init: RequestInit = {}) =>
    new Promise<Response>((resolve, reject) => {
      // Forced colour or debug logging would corrupt the output we parse.
      const env: NodeJS.ProcessEnv = {
        ...process.env,
        GH_PROMPT_DISABLED: "1",
        GH_NO_UPDATE_NOTIFIER: "1",
        NO_COLOR: "1",
        CLICOLOR_FORCE: "0",
      };
      delete env.GH_FORCE_TTY;
      delete env.GH_DEBUG;
      const input = typeof init.body === "string" ? ["--input", "-"] : [];
      const args = ["api", ...target(String(url), init), "--hostname", host, "--include", ...input];
      const child = spawn("gh", args, { env, windowsHide: true });
      const out: Buffer[] = [];
      let size = 0,
        errors = "";
      const stop = (error: Error) => {
        clearTimeout(timer);
        child.kill("SIGKILL");
        child.stdout.destroy();
        child.stderr.destroy();
        reject(error);
      };
      // Plain errors are retried by request(); a timeout and SyncErrors are final.
      const timer = setTimeout(() => stop(new DOMException("timeout", "TimeoutError")), 30_000);
      init.signal?.addEventListener("abort", () => stop(new DOMException("timeout", "TimeoutError")), { once: true });
      child.on("error", (e: NodeJS.ErrnoException) =>
        stop(
          e.code === "ENOENT"
            ? new SyncError(
                "The GitHub CLI (gh) is not installed on this computer. Get it at cli.github.com, or choose to paste a token.",
              )
            : new SyncError("The GitHub CLI could not be started. Choose to paste a token instead."),
        ),
      );
      child.stdout.on("data", (d: Buffer) => {
        size += d.length;
        if (size > MAX_BYTES) stop(new SyncError("GitHub sent more data than expected. Nothing was saved."));
        else out.push(d);
      });
      child.stderr.on("data", (d: Buffer) => {
        if (errors.length < 10_000) errors += d;
      });
      child.on("close", (code) => {
        clearTimeout(timer);
        const response = parse(Buffer.concat(out).toString("utf8"));
        if (response) return resolve(response);
        if (code === 4 || /gh auth login/.test(errors)) {
          return reject(
            new SyncError(
              `The GitHub CLI is not signed in to ${host}. Run "gh auth login --hostname ${host}" in a terminal, then try again.`,
              401,
            ),
          );
        }
        if (/x509|certificate/i.test(errors)) {
          return reject(
            new SyncError(
              `The GitHub CLI does not trust the certificate of ${host}. Ask IT to add your company's certificate to this computer.`,
            ),
          );
        }
        reject(new Error("no response"));
      });
      child.stdin.on("error", () => {}); // gh may exit before reading the body
      child.stdin.end(typeof init.body === "string" ? init.body : "");
    })) as Net["fetch"];
}

/** `gh api --include` prints the status line, the headers, a blank line, then the body. */
function parse(text: string): Response | null {
  const status = Number(/^HTTP\/[\d.]+ (\d{3})/.exec(text)?.[1]);
  const gap = /\r?\n\r?\n/.exec(text);
  if (!(status >= 200 && status <= 599) || !gap) return null;
  const headers = new Headers();
  for (const line of text.slice(0, gap.index).split(/\r?\n/).slice(1)) {
    const m = /^([!#$%&'*+.^_`|~0-9A-Za-z-]+):[ \t]*([\t\x20-\x7e]*)/.exec(line);
    const [, name, value = ""] = m ?? [];
    if (name) headers.append(name, value);
  }
  const body = status === 204 || status === 205 || status === 304 ? null : text.slice(gap.index + gap[0].length);
  return new Response(body, { status, headers });
}

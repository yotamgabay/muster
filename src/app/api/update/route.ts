import { busy } from "@/lib/meetings/recording";
import { runningJob } from "@/lib/meetings/store";
import {
  explain,
  type Failure,
  install,
  installed,
  latestBuild,
  readState,
  SOURCE,
  type Step,
  systemOf,
  UpdateError,
  type UpdateStatus,
  writeState,
} from "@/lib/update";

type Result = { ok: boolean; message: string; build?: number; failure?: Failure };
const fail = (message: string): Result => ({ ok: false, message });
const shared = globalThis as {
  musterLatest?: { at: number; latest: number | null; error?: string };
  musterUpdating?: boolean;
  musterRestarting?: boolean;
  musterUpdate?: UpdateStatus;
};

/** Whether the Host names this computer. Another site's name can resolve here, but its Host header is still its own. */
function onThisComputer(host: string): boolean {
  let hostname = "";
  try {
    hostname = new URL(`http://${host}`).hostname;
  } catch {
    // Not a host name; refused.
  }
  return hostname === "localhost" || hostname === "127.0.0.1";
}

/**
 * Downloads and unpacks the newest build, then restarts through the launcher. Only from Troop's own page, and never
 * while a meeting is recorded or transcribed or a summary is written. Takes no input from the page.
 *
 * A plain request, not a server action: an action waits its turn behind the others in the tab, so every save would
 * wait until the download ended. A route handler gets no origin check from Next, so the Origin is checked here.
 */
export async function POST(req: Request) {
  const host = req.headers.get("host") ?? "";
  if (req.headers.get("origin") !== `http://${host}`)
    return Response.json({ message: "Not allowed." }, { status: 403 });
  return Response.json(await run(host));
}

/** What the page shows while an update runs, and after one failed. Only this computer may read it. */
export async function GET(req: Request) {
  const host = req.headers.get("host") ?? "";
  if (!onThisComputer(host)) return Response.json({ message: "Not allowed." }, { status: 403 });
  return Response.json(shared.musterUpdate ?? { running: false });
}

async function run(host: string): Promise<Result> {
  const me = installed();
  const system = systemOf();
  if (!me || !system) return fail("Updates are for an installed Troop.");
  if (!onThisComputer(host)) return fail("Update from Troop at localhost:4747.");
  if (shared.musterUpdating) return fail("An update is already running.");
  // A new try replaces the last result, so an old failure does not reach the top bar.
  shared.musterUpdate = undefined;
  if (busy()) return fail("A meeting is being recorded or transcribed. Update when it is finished.");
  if (runningJob() !== null) return fail("A summary is being written. Update when it is finished.");

  shared.musterUpdating = true;
  shared.musterUpdate = { running: true, progress: { step: "check" } };
  let restarting = false;
  let step: Step = "check";
  let latest: number | undefined;
  const stop = (message: string): Result => {
    shared.musterUpdate = { running: false, message };
    return fail(message);
  };
  try {
    const found = await latestBuild();
    if (found === null) {
      const failure = explain(new UpdateError("", { kind: "release" }), "check");
      shared.musterUpdate = { running: false, failure };
      return { ok: false, message: failure.reason, failure };
    }
    latest = found;
    shared.musterUpdate = { running: true, build: latest, progress: { step } };
    if (latest <= me.build) return stop("Troop is already up to date.");
    const before = readState(me.root);
    await install(me.root, before, latest, SOURCE, system, {
      onProgress: (p) => {
        step = p.step;
        shared.musterUpdate = { running: true, build: latest, progress: p };
      },
    });
    shared.musterLatest = { at: Date.now(), latest };
    // A meeting or summary may have started while the archive came down. Then the update waits, and the old state is put back.
    if (busy() || runningJob() !== null) {
      writeState(me.root, before);
      return stop("A meeting or summary started while the update was downloading, so the update waits.");
    }
    // No await between the check and this flag, so no recording can start in between.
    restarting = true;
    shared.musterRestarting = true;
    shared.musterUpdate = { running: true, build: latest, progress: { step: "restart" } };
    // Exit 75 tells the launcher to start the version named in current.json. The response goes out first.
    setTimeout(() => process.exit(75), 500);
    return { ok: true, message: "Restarting…", build: latest };
  } catch (e) {
    const failure = explain(e, step, latest);
    shared.musterUpdate = { running: false, failure };
    return { ok: false, message: failure.reason, failure };
  } finally {
    if (!restarting) shared.musterUpdating = false;
  }
}

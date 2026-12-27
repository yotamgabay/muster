import { busy } from "@/lib/meetings/recording";
import { runningJob } from "@/lib/meetings/store";
import { install, installed, latestBuild, readState, SOURCE, systemOf, UpdateError, writeState } from "@/lib/update";

type Result = { ok: boolean; message: string; build?: number };
const fail = (message: string): Result => ({ ok: false, message });
const UPDATE_CHECK_FAILED = "Could not check for updates. Check the internet connection, then try again.";
const shared = globalThis as {
  musterLatest?: { at: number; latest: number | null };
  musterUpdating?: boolean;
  musterRestarting?: boolean;
};

/**
 * Downloads and unpacks the newest build, then restarts through the launcher. Only from Muster's own page, and never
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

async function run(host: string): Promise<Result> {
  const me = installed();
  const system = systemOf();
  if (!me || !system) return fail("Updates are for an installed Muster.");
  // DNS rebinding: another site's name can resolve to this computer, but its Host header is still its own.
  let hostname = "";
  try {
    hostname = new URL(`http://${host}`).hostname;
  } catch {
    // Not a host name; refused below.
  }
  if (hostname !== "localhost" && hostname !== "127.0.0.1") return fail("Update from Muster at localhost:4747.");
  if (busy()) return fail("A meeting is being recorded or transcribed. Update when it is finished.");
  if (runningJob() !== null) return fail("A summary is being written. Update when it is finished.");
  if (shared.musterUpdating) return fail("An update is already running.");

  shared.musterUpdating = true;
  let restarting = false;
  try {
    const latest = await latestBuild();
    if (latest === null) return fail(UPDATE_CHECK_FAILED);
    if (latest <= me.build) return fail("Muster is already up to date.");
    const before = readState(me.root);
    await install(me.root, before, latest, SOURCE, system);
    shared.musterLatest = { at: Date.now(), latest };
    // A meeting or summary may have started while the archive came down. Then the update waits, and the old state is put back.
    if (busy() || runningJob() !== null) {
      writeState(me.root, before);
      return fail("A meeting or summary started while the update was downloading, so the update waits.");
    }
    // No await between the check and this flag, so no recording can start in between.
    restarting = true;
    shared.musterRestarting = true;
    // Exit 75 tells the launcher to start the version named in current.json. The response goes out first.
    setTimeout(() => process.exit(75), 500);
    return { ok: true, message: "Restarting…", build: latest };
  } catch (e) {
    const message = "The update could not be installed. Muster stays on this version.";
    return fail(e instanceof UpdateError ? e.message : message);
  } finally {
    if (!restarting) shared.musterUpdating = false;
  }
}

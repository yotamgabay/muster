import { revalidatePath } from "next/cache";
import { push, visibility } from "@/lib/brain/github";
import { failure, prepare, wanted } from "@/lib/brain/run";
import * as store from "@/lib/brain/store";
import { getMode, getSettings, hasSecret, type Mode, saveSettings } from "@/lib/db";
import { asker } from "@/lib/meetings/models";
import { listTeamWords } from "@/lib/meetings/store";
import { normalizeRepo } from "@/lib/sync/validate";

/** `listed` is true when the message is also stored on an item of the Knowledge page. */
type Answer = { ok: boolean; message: string; confirm?: boolean; listed?: boolean };
const fail = (message: string): Answer => ({ ok: false, message });

async function save(mode: Mode, typed: unknown, confirmed: boolean): Promise<Answer> {
  const { githubHost: host, githubAuth: auth } = getSettings(mode);
  const repo = typeof typed === "string" ? normalizeRepo(typed, host) : null;
  if (!repo) return fail("Enter the repository as owner/repo.");
  if (auth === "token" && !hasSecret("githubToken", mode)) return fail("Save a GitHub token on the GitHub card first.");
  const seen = await visibility(mode, repo);
  if (seen === "public") return fail("This repository is public. Choose a private one.");
  if (seen === "internal" && !confirmed)
    return { ok: false, confirm: true, message: "Everyone in your company can see this repository." };
  if (getSettings(mode).githubHost !== host) return fail("The GitHub host changed. Save again.");
  saveSettings({ brainRepo: repo, brainHost: host, brainInternal: seen === "internal" }, mode);
  return { ok: true, message: "Saved." };
}

async function propose(mode: Mode, meetingId: unknown): Promise<Answer> {
  const run = Number.isInteger(meetingId) ? store.getRun(mode, meetingId as number) : null;
  if (!run) return fail("There is nothing to try again.");
  const id = meetingId as number;
  if (!wanted(mode, id, run.model)) return fail("Brain is off for this meeting. Check it under Settings.");
  const terms = listTeamWords(mode).map((w) => w.word);
  const apply = await prepare(mode, id, run.model, asker(run.model), terms, AbortSignal.timeout(600_000));
  apply?.();
  const left = store.listRuns(mode).find((r) => r.meetingId === id);
  return left ? { ...fail(left.message), listed: true } : { ok: true, message: "" };
}

async function act(body: Record<string, unknown>): Promise<Answer> {
  const mode = getMode();
  if (body.from !== mode) return fail("Troop now shows other data than this page. Reload the page.");
  if (mode !== "live") return fail("Sample data is never written anywhere.");
  switch (body.action) {
    case "save":
      return save(mode, body.repo, body.confirmInternal === true);
    case "off":
      saveSettings({ brainRepo: "", brainHost: "", brainInternal: false }, mode);
      return { ok: true, message: "Turned off." };
    case "push": {
      const r = await push(mode);
      return r.ok ? r : { ...r, listed: true };
    }
    case "propose":
      return propose(mode, body.meetingId);
    default:
      return fail("Not allowed.");
  }
}

/** Network work lives here, not in server actions, so it holds up no save. Next checks no Origin on a route. */
export async function POST(req: Request) {
  const host = req.headers.get("host") ?? "";
  if (req.headers.get("origin") !== `http://${host}`)
    return Response.json({ ok: false, message: "Not allowed." }, { status: 403 });
  const body = await req.json().catch(() => null);
  const answer = await act(body ?? {}).catch((e) => fail(failure(e)));
  revalidatePath("/", "layout");
  return Response.json(answer);
}

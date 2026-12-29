import { revalidatePath } from "next/cache";
import { getMode, getSettings, listMembers, saveSettings } from "@/lib/db";
import { leadOf } from "@/lib/meetings/mine";
import { listModels } from "@/lib/meetings/models";
import * as store from "@/lib/meetings/store";
import { CORRECTED, summarise } from "@/lib/meetings/summary";
import type { Result } from "./actions";

const fail = (message: string): Result => ({ ok: false, message });
const done = (message = ""): Result => {
  revalidatePath("/", "layout");
  return { ok: true, message };
};
const isId = (v: unknown): v is number => Number.isInteger(v) && (v as number) > 0;
const GONE = "That meeting no longer exists.";
const STALE = "Troop now shows other data than this page. Reload the page.";

/**
 * Starts a summary from api/summary, not a server action: writing one waits for LiteLLM to list its models, and a
 * server action waits its turn behind the others in the tab. So saves go through while this waits, and the meeting
 * is read again after the wait.
 */
export async function startSummary(id: unknown, model: unknown, fresh: unknown, from: unknown): Promise<Result> {
  if (from !== getMode()) return fail(STALE);
  if (!isId(id) || !store.getMeeting(id)) return fail(GONE);
  if (store.runningJob() !== null) return fail("Another summary is still running. Try again when it is finished.");
  const mode = getMode();
  const { models, problem } = await listModels(model);
  const meeting = store.getMeeting(id);
  if (!meeting || getMode() !== mode) return fail(GONE);
  if (typeof model !== "string" || !models.some((m) => m.id === model))
    return fail(problem || "That model is not available now. Choose another one.");
  if (store.runningJob() !== null) return fail("Another summary is still running. Try again when it is finished.");
  if (getSettings().summaryModel !== model) saveSettings({ summaryModel: model });
  const members = listMembers();
  const names = new Map(store.listVoices(meeting.id).map((v) => [v.id, store.voiceName(v, members)]));
  const lines = store.listLines(meeting.id).map((l) => ({ ...l, who: names.get(l.voiceId) ?? "" }));
  if (!lines.length) return fail("There is no transcript to summarise yet.");
  const rec = store.getRecording(meeting.id);
  if (rec?.state === "working") return fail("The transcript is being written. Get the summary when it is done.");
  const fix = rec !== null && rec.stage !== CORRECTED;
  const team = store.listTeamWords(mode);
  const terms = team.map((w) => w.word);
  const pairs = team.map(({ heard, word }) => ({ heard, word }));
  // Who a task may name: the active team, the guests, and the lead.
  // The lead comes first, under the plain member name, so the member listed after them wins where they are listed twice
  // (see namedOwner). A namesake's mark is not part of the name a task is written with.
  const me = leadOf(getSettings().me, members);
  const lead = me && { memberId: me.memberId, name: members.find((x) => x.id === me.memberId)?.name ?? me.name };
  const people = [
    ...(lead ? [lead] : []),
    ...members.filter((x) => x.active).map((x) => ({ memberId: x.id, name: x.name })),
    ...store.listGuests().map((g) => ({ memberId: null, name: g.name })),
  ];
  void summarise(
    { meetingId: meeting.id, kind: meeting.kind, model, lines, fix, terms, pairs, people },
    fresh === true,
  );
  return done();
}

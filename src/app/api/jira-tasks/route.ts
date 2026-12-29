import { revalidatePath } from "next/cache";
import { isDay } from "@/lib/dates";
import { getMode } from "@/lib/db";
import { getMeeting, listPoints } from "@/lib/meetings/store";
import { assignees, draftTasks } from "@/lib/meetings/tasks";
import type { Net } from "@/lib/sync/http";
import { createOne, jiraAccess, newCache } from "@/lib/sync/jira-create";
import type { CreateResult, Draft } from "@/lib/tasks";

const STALE = "Troop now shows other data than this page. Reload the page.";
const refuse = (message: string, status = 200) => Response.json({ ok: false, message, results: [] }, { status });
const net: Net = { fetch: (...a) => fetch(...a) };

/** The drafts as sent by the page, or why they are refused. All are checked before anything is sent. */
function read(value: unknown, meetingId: number, projects: string[]): Draft[] | string {
  if (!Array.isArray(value) || !value.length || value.length > 100) return "Choose what to create.";
  const points = new Set(listPoints(meetingId).map((p) => p.id));
  const people = new Set(assignees().map((p) => p.id));
  const seen = new Set<number>();
  const out: Draft[] = [];
  for (const v of value) {
    const d = (v ?? {}) as Record<string, unknown>;
    const pointId = d.pointId as number;
    if (!points.has(pointId) || seen.has(pointId)) return "An item is no longer in this meeting. Draft again.";
    seen.add(pointId);
    const { title, body, project, type, assignee, due } = d;
    if (typeof project !== "string" || !projects.includes(project)) return "Choose a project from the list.";
    if (typeof type !== "string" || !type || type.length > 100) return "Choose an issue type.";
    if (typeof title !== "string" || !title.trim() || title.length > 255 || /[\r\n]/.test(title))
      return "Give each task a title of up to 255 characters.";
    if (typeof body !== "string" || body.length > 10_000) return "A description is longer than 10,000 characters.";
    if (due !== "" && !isDay(due)) return "Choose a date, or leave it empty.";
    if (typeof assignee !== "string" || (assignee && !people.has(assignee))) return "Choose an assignee from the list.";
    out.push({ pointId, title: title.trim(), body, project, type, assignee, due });
  }
  return out;
}

/**
 * Drafts Jira tasks, or creates the ones the lead reviewed. A route handler, because drafting waits on a model and a
 * server action would hold back every other one in the tab. It gets no origin check from Next, so the Origin is
 * checked here.
 */
export async function POST(req: Request) {
  if (req.headers.get("origin") !== `http://${req.headers.get("host") ?? ""}`) return refuse("Not allowed.", 403);
  const sent = (await req.json().catch(() => null)) as Record<string, unknown> | null;
  const action = sent?.action;
  if (!sent || (action !== "draft" && action !== "create")) return refuse("Unknown request.", 400);
  const mode = getMode();
  if (sent.from !== mode) return refuse(STALE);
  const meetingId = sent.meetingId as number;
  if (!Number.isInteger(meetingId) || !getMeeting(meetingId, mode)) return refuse("That meeting no longer exists.");
  const pointId = typeof sent.pointId === "number" ? sent.pointId : undefined;
  if (action === "draft") return Response.json(await draftTasks(meetingId, net, pointId));

  if (mode === "demo") return refuse("Sample data is never sent to Jira.");
  const access = jiraAccess(mode);
  if (!access) return refuse("Connect Jira in Settings first.");
  const drafts = read(sent.drafts, meetingId, access.projects);
  if (typeof drafts === "string") return refuse(drafts);

  const results: CreateResult[] = [];
  const cache = newCache();
  let stopped = false;
  // One at a time, so a refused token stops the rest.
  for (const draft of drafts) {
    // The data on screen was switched while sending: nothing more is sent.
    if (stopped || getMode() !== mode) {
      results.push({ pointId: draft.pointId, ok: false, message: "Not sent." });
      continue;
    }
    const { stop, ...result } = await createOne(mode, access, draft, cache, net);
    stopped = !!stop;
    results.push(result);
  }
  revalidatePath("/", "layout");
  return Response.json({ ok: true, message: "", results });
}

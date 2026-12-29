/**
 * Creating Jira tickets: the only place Troop writes to Jira, and only when the lead presses Create. Server only.
 * Everything else here reads.
 */
import { randomBytes } from "node:crypto";
import { addDays, toDay } from "../dates";
import { getSecret, getSettings, type Mode } from "../db";
import { addCreatedIssue, claimRetry, dropTask, reserveTask, saveTaskKey, taskMark } from "../meetings/store";
import { type CreateResult, type Draft, toAdf } from "../tasks";
import { isToken, type Net, SyncError, shown } from "./http";
import { client } from "./jira";
import { normalizeJiraSite, PROJECT_KEY } from "./validate";

export type JiraAccess = { site: string; email: string; token: string; projects: string[] };
export type TypeMeta = { id: string; name: string };
export type ProjectMeta = { key: string; name: string; types: TypeMeta[]; canCreate: boolean };
export type FieldMeta = { id: string; name: string; required: boolean; hasDefault: boolean };

/** Null until site, email, token and a project are all there. */
export function jiraAccess(mode: Mode): JiraAccess | null {
  const s = getSettings(mode);
  const site = normalizeJiraSite(s.jiraSite);
  const token = getSecret("jiraToken", mode) ?? "";
  const projects = s.jiraProjects.map((p) => p.toUpperCase()).filter((p) => PROJECT_KEY.test(p));
  return site && s.jiraEmail && isToken(token) && projects.length
    ? { site, email: s.jiraEmail, token, projects }
    : null;
}

const call = (a: JiraAccess, net: Net) => client(a.site, a.email, a.token, net);
export const noPermission = (project: string) =>
  `Your Jira token may not create tickets in ${project}. It needs the Create issues permission (scope write:jira-work).`;

/** Every entry of a paged createmeta list. */
async function paged<T>(a: JiraAccess, net: Net, path: string, names: string[], what: string): Promise<T[]> {
  const out: T[] = [];
  for (let page = 0; page < 20; page++) {
    const body = await call(a, net)<Record<string, unknown>>(`${path}?startAt=${out.length}&maxResults=50`, what);
    const list = names.map((n) => body[n]).find(Array.isArray) as T[] | undefined;
    out.push(...(list ?? []));
    const total = typeof body.total === "number" ? body.total : null;
    if (!list?.length || (total === null ? list.length < 50 : out.length >= total)) break;
  }
  return out;
}

export async function readProject(a: JiraAccess, key: string, net: Net): Promise<ProjectMeta> {
  const what = `project ${key}`;
  const project = await call(a, net)<{ name?: string }>(`/rest/api/3/project/${key}`, what);
  const mine = await call(a, net)<{ permissions?: Record<string, { havePermission?: boolean }> }>(
    `/rest/api/3/mypermissions?projectKey=${key}&permissions=CREATE_ISSUES,ASSIGN_ISSUES`,
    what,
  );
  const types = await paged<{ id: string; name: string; subtask?: boolean; hierarchyLevel?: number }>(
    a,
    net,
    `/rest/api/3/issue/createmeta/${key}/issuetypes`,
    ["issueTypes", "values"],
    `the issue types of ${key}`,
  );
  return {
    key,
    name: project.name ?? key,
    types: types.filter((t) => !t.subtask && t.hierarchyLevel !== 1).map((t) => ({ id: String(t.id), name: t.name })),
    canCreate: mine.permissions?.CREATE_ISSUES?.havePermission !== false,
  };
}

export async function readFields(a: JiraAccess, key: string, typeId: string, net: Net): Promise<FieldMeta[]> {
  const raw = await paged<{
    fieldId?: string;
    key?: string;
    name?: string;
    required?: boolean;
    hasDefaultValue?: boolean;
  }>(
    a,
    net,
    `/rest/api/3/issue/createmeta/${key}/issuetypes/${encodeURIComponent(typeId)}`,
    ["fields", "values"],
    `the fields of ${key}`,
  );
  return raw.map((f) => {
    const id = f.fieldId ?? f.key ?? "";
    return { id, name: f.name ?? id, required: !!f.required, hasDefault: !!f.hasDefaultValue };
  });
}

type Sent =
  { kind: "created"; key: string } | { kind: "rejected"; status: number; message: string } | { kind: "unknown" };

function refusal(status: number, body: string, project: string, token: string, meta: FieldMeta[]): string {
  if (status === 401) return "Jira rejected the token.";
  if (status === 403) return noPermission(project);
  if (status === 400) {
    try {
      const r = JSON.parse(body) as { errors?: Record<string, unknown>; errorMessages?: unknown[] };
      const names = new Map(meta.map((f) => [f.id, f.name] as const));
      const named = (text: string) => text.replace(/\bcustomfield_\d+\b/g, (id) => names.get(id) ?? id);
      const said = [
        ...(r.errorMessages ?? []).map((m) => named(String(m))),
        ...Object.entries(r.errors ?? {}).map(
          ([field, why]) => `${names.get(field) ?? field}: ${named(String(why))}`,
        ),
      ].join(" ");
      if (said) return `Jira did not accept it. ${shown(said, token)}`;
    } catch {
      // Not JSON: the status is all there is to say.
    }
  }
  return `Jira returned an error (${status}). Nothing was created.`;
}

/** One POST, never repeated: a second one could create a second ticket. So request(), which retries, is not used. */
export async function postIssue(
  a: JiraAccess,
  fields: object,
  project: string,
  net: Net,
  meta: FieldMeta[],
): Promise<Sent> {
  try {
    const res = await net.fetch(`https://${a.site}/rest/api/3/issue`, {
      method: "POST",
      redirect: "manual",
      signal: AbortSignal.timeout(30_000),
      headers: {
        Authorization: `Basic ${Buffer.from(`${a.email}:${a.token}`).toString("base64")}`,
        Accept: "application/json",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ fields }),
    });
    if (res.status === 201) {
      const key = ((await res.json()) as { key?: unknown }).key;
      if (typeof key === "string" && /^[A-Z][A-Z0-9_]+-\d+$/i.test(key)) return { kind: "created", key };
      return { kind: "unknown" };
    }
    if (res.status >= 300 && res.status < 500) {
      const body = await res.text().catch(() => "");
      return { kind: "rejected", status: res.status, message: refusal(res.status, body, project, a.token, meta) };
    }
    return { kind: "unknown" };
  } catch {
    return { kind: "unknown" };
  }
}

/** The ticket an unanswered send made, or null. Throws when Jira cannot be searched. */
export async function findSent(
  a: JiraAccess,
  mark: { project: string; label: string; summary: string; attemptedAt: string },
  net: Net,
): Promise<string | null> {
  if (!PROJECT_KEY.test(mark.project)) throw new SyncError("The project key is not valid.");
  const since = addDays(toDay(new Date(mark.attemptedAt)), -1);
  const jql = `project = "${mark.project}" AND reporter = currentUser() AND created >= "${since}" ORDER BY created DESC`;
  const seen = new Set<string>();
  for (let token: string | undefined; ; ) {
    const page: {
      issues?: { key: string; fields?: { summary?: string; labels?: string[] } }[];
      nextPageToken?: string;
      isLast?: boolean;
    } = await call(a, net)("/rest/api/3/search/jql", "recent tickets", {
      jql,
      fields: ["summary", "labels"],
      maxResults: 100,
      nextPageToken: token,
    });
    const found = page.issues?.find((i) =>
      mark.label ? i.fields?.labels?.includes(mark.label) : i.fields?.summary === mark.summary,
    );
    if (found) return found.key;
    token = page.nextPageToken;
    if (page.isLast || !token || seen.has(token)) return null;
    seen.add(token);
  }
}

/** Metadata read once per request, however many drafts share a project and type. */
export type Cache = { projects: Map<string, ProjectMeta>; fields: Map<string, FieldMeta[]> };
export const newCache = (): Cache => ({ projects: new Map(), fields: new Map() });

const PENDING_MS = 2 * 60_000;
const AGAIN = "Press Create again in 2 minutes; Troop checks first.";
/** Fields Troop can fill, or that Jira fills by itself. */
const OURS = ["project", "issuetype", "summary", "description", "assignee", "duedate", "labels", "reporter"];

export type Created = CreateResult & { stop?: boolean };

export async function createOne(mode: Mode, a: JiraAccess, draft: Draft, cache: Cache, net: Net): Promise<Created> {
  const { pointId, project } = draft;
  const fail = (message: string, stop = false): Created => ({ pointId, ok: false, message, stop });
  const link = (key: string) => `https://${a.site}/browse/${key}`;
  const done = (key: string, message = ""): Created => ({ pointId, ok: true, message, key, url: link(key) });

  const mark = taskMark(pointId, mode);
  if (mark?.key) return { pointId, ok: true, message: "", key: mark.key, url: mark.url };
  if (mark) {
    if (Date.now() - Date.parse(mark.attemptedAt) < PENDING_MS)
      return fail(`Troop sent this a moment ago, and it may have been created. ${AGAIN}`);
    try {
      const key = await findSent(a, mark, net);
      if (key) {
        saveTaskKey(mode, pointId, key, link(key));
        return done(key);
      }
    } catch (e) {
      const why = e instanceof SyncError ? ` ${e.message}` : "";
      return fail(`Troop could not check whether it was already created, so nothing was sent.${why}`);
    }
  }

  let type: TypeMeta | undefined;
  let meta: FieldMeta[];
  try {
    let p = cache.projects.get(project);
    if (!p) {
      p = await readProject(a, project, net);
      cache.projects.set(project, p);
    }
    type = p.types.find((t) => t.name === draft.type);
    if (!type) return fail(`Choose an issue type of ${project} from the list.`);
    const id = `${project}/${type.id}`;
    meta = cache.fields.get(id) ?? (await readFields(a, project, type.id, net));
    cache.fields.set(id, meta);
  } catch (e) {
    if (!(e instanceof SyncError)) return fail("Jira could not be read, so nothing was sent.");
    if (e.status === 403) return fail(noPermission(project), true);
    return fail(e.message, e.status === 401);
  }

  const has = (id: string) => meta.some((f) => f.id === id);
  const values: Record<string, unknown> = {
    description: draft.body.trim() ? toAdf(draft.body) : null,
    assignee: draft.assignee ? { accountId: draft.assignee } : null,
    duedate: draft.due || null,
  };
  const missing = meta.find(
    (f) => f.required && !f.hasDefault && (!OURS.includes(f.id) || (f.id in values && !values[f.id])),
  );
  if (missing)
    return fail(
      `Jira requires ${missing.name} for ${draft.type} in ${project}. Choose another type or create it in Jira.`,
    );

  // The label finds the ticket again when Jira's answer is lost. A type without labels is found by its title.
  const label = has("labels") ? mark?.label || `troop-${randomBytes(8).toString("hex")}` : "";
  const next = { label, project, summary: draft.title, attemptedAt: new Date().toISOString() };
  // Written before the send, and only one request can write it.
  const mine = mark ? claimRetry(mode, pointId, mark.attemptedAt, next) : reserveTask(mode, { pointId, ...next });
  if (!mine) return fail(`This is being sent already. ${AGAIN}`);

  const fields: Record<string, unknown> = {
    project: { key: project },
    issuetype: { id: type.id },
    summary: draft.title,
  };
  for (const [id, value] of Object.entries(values)) if (value && has(id)) fields[id] = value;
  if (label) fields.labels = [label];

  const sent = await postIssue(a, fields, project, net, meta);
  if (sent.kind === "rejected") {
    dropTask(mode, pointId);
    return fail(sent.message, sent.status === 401 || sent.status === 403);
  }
  if (sent.kind === "unknown") return fail(`Jira did not answer. It may have been created. ${AGAIN}`);
  saveTaskKey(mode, pointId, sent.key, link(sent.key));
  const now = new Date().toISOString();
  addCreatedIssue(mode, {
    key: sent.key,
    summary: draft.title,
    type: draft.type,
    status: "To Do",
    statusCategory: "todo",
    assigneeId: fields.assignee ? draft.assignee : null,
    points: null,
    createdAt: now,
    resolvedAt: null,
    sprintId: null,
    url: link(sent.key),
    updatedAt: now,
    estimate: null,
    estimateText: null,
  });
  const left = [
    draft.assignee && !fields.assignee ? "assignee" : "",
    draft.due && !fields.duedate ? "due date" : "",
  ].filter(Boolean);
  return done(
    sent.key,
    left.length ? `Created without the ${left.join(" and ")}: ${draft.type} in ${project} does not take it.` : "",
  );
}

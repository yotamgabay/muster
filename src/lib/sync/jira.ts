import { readEstimate } from "../estimate";
import type { DirectoryUser, Epic, EpicTicket, Issue, Sprint, Transition } from "../types";
import { isToken, type Net, request, SyncError } from "./http";
import { normalizeJiraSite, PROJECT_KEY } from "./validate";

/*
 * Jira Cloud REST v3 and Agile 1.0:
 * POST /rest/api/3/search/jql (nextPageToken), POST /rest/api/3/changelog/bulkfetch,
 * GET /rest/api/3/field, GET /rest/agile/1.0/board/{id}/sprint.
 */

export interface JiraConfig {
  site: string;
  email: string;
  token: string;
  projects: string[];
  boardId: number | null;
  historyDays: number;
  /** The custom field id the team writes its estimate in. */
  estimateField?: string | null;
}
export interface JiraData {
  issues: Issue[];
  transitions: Transition[];
  sprints: Sprint[];
  users: DirectoryUser[];
  /** Custom fields of the site, for the estimate field picker. */
  fields: { id: string; name: string }[];
  /** The estimate field the issues' estimates were read from. */
  estimateReadId: string | null;
  /** Epics of the projects, and every child ticket of them, whatever its date. */
  epics: Epic[];
  epicTickets: EpicTicket[];
}

export interface RawUser {
  accountId?: string;
  displayName?: string;
  accountType?: string;
}
export interface RawSprint {
  id?: number;
  name?: string;
  state?: string;
  startDate?: string;
  endDate?: string;
  completeDate?: string;
}
export interface RawFields {
  summary?: string;
  issuetype?: { name?: string; hierarchyLevel?: number } | null;
  status?: { name?: string; statusCategory?: { key?: string } } | null;
  assignee?: RawUser | null;
  created?: string;
  resolutiondate?: string | null;
  statuscategorychangedate?: string | null;
  updated?: string | null;
  parent?: { key?: string } | null;
  /** Custom fields such as story points and sprints, by id. */
  [field: string]: unknown;
}
export interface RawIssue {
  id: string;
  key: string;
  fields: RawFields;
}
export interface RawHistory {
  created?: string | number;
  items?: {
    field?: string;
    fieldId?: string;
    fromString?: unknown;
    toString?: unknown;
    from?: unknown;
    to?: unknown;
  }[];
}
export interface Fields {
  points: string[];
  sprint: string | null;
  /** The team's own estimate field, when one is picked. */
  estimate?: string | null;
}

/** ISO UTC from Jira's "2024-01-01T10:00:00.000+0200". Bulk changelogs can also send epoch numbers. */
export function toIso(v: unknown): string | null {
  const ms = typeof v === "number" ? (v < 1e11 ? v * 1000 : v) : typeof v === "string" ? Date.parse(v) : NaN;
  return Number.isFinite(ms) ? new Date(ms).toISOString() : null;
}

export function findFields(fields: { id: string; name?: string; schema?: { custom?: string } }[]): Fields {
  return {
    points: ["story points", "story point estimate"].flatMap((n) =>
      fields.filter((f) => f.name?.trim().toLowerCase() === n).map((f) => f.id),
    ),
    sprint: fields.find((f) => f.schema?.custom === "com.pyxis.greenhopper.jira:gh-sprint")?.id ?? null,
  };
}

export function toSprint(s: RawSprint): Sprint | null {
  const state = s.state?.toLowerCase();
  if (typeof s.id !== "number" || (state !== "active" && state !== "future" && state !== "closed")) return null;
  return {
    id: s.id,
    name: s.name ?? `Sprint ${s.id}`,
    state,
    startAt: toIso(s.startDate),
    endAt: toIso(s.endDate),
    completedAt: toIso(s.completeDate),
  };
}

/** The active sprint, else the next future one, else the last closed one. */
export function currentSprint(all: Sprint[]): Sprint | null {
  const by = (state: Sprint["state"], key: (s: Sprint) => string | null | undefined) =>
    all
      .filter((s) => s.state === state)
      .sort((a, b) => (key(a) ?? "9999").localeCompare(key(b) ?? "9999") || a.id - b.id);
  return (
    by("active", (s) => s.startAt)[0] ??
    by("future", (s) => s.startAt)[0] ??
    by("closed", (s) => s.completedAt ?? s.endAt).at(-1) ??
    null
  );
}

export function sprintsOf(raw: RawIssue, fields: Fields): Sprint[] {
  const v = fields.sprint ? raw.fields[fields.sprint] : null;
  return Array.isArray(v) ? v.map((x: RawSprint) => toSprint(x)).filter((s) => s !== null) : [];
}

/** An epic, or anything above it (an initiative): never counted as a ticket. */
export const isEpic = (raw: RawIssue) =>
  (raw.fields.issuetype?.hierarchyLevel ?? 0) >= 1 || raw.fields.issuetype?.name?.toLowerCase() === "epic";

/** Jira's status category key as the app's three stages. */
const toCategory = (key: string | undefined): Issue["statusCategory"] =>
  key === "done" ? "done" : key === "indeterminate" ? "doing" : "todo";

export function toIssue(raw: RawIssue, fields: Fields, site: string): Issue {
  const f = raw.fields;
  const points = fields.points.map((id) => f[id]).find((v): v is number => typeof v === "number");
  const est = readEstimate(fields.estimate ? f[fields.estimate] : null);
  return {
    key: raw.key,
    summary: f.summary ?? "",
    type: f.issuetype?.name ?? "",
    status: f.status?.name ?? "",
    statusCategory: toCategory(f.status?.statusCategory?.key),
    assigneeId: f.assignee?.accountId ?? null,
    points: points ?? null,
    createdAt: toIso(f.created) ?? new Date(0).toISOString(),
    resolvedAt: toIso(f.resolutiondate),
    sprintId: currentSprint(sprintsOf(raw, fields))?.id ?? null,
    url: `https://${site}/browse/${raw.key}`,
    updatedAt: toIso(f.updated),
    estimate: est.days,
    estimateText: est.unread,
  };
}

/** Status changes only, oldest first, without duplicates. */
export function toTransitions(issueKey: string, histories: RawHistory[]): Transition[] {
  const out = new Map<string, Transition>();
  for (const h of histories) {
    const at = toIso(h.created);
    if (!at) continue;
    for (const i of h.items ?? []) {
      if ((i.fieldId ?? i.field) !== "status") continue;
      // "toString" also exists on every object, so check the type rather than presence.
      const from = typeof i.fromString === "string" ? i.fromString : "";
      const to = typeof i.toString === "string" ? i.toString : "";
      if (to) out.set(JSON.stringify([at, from, to]), { issueKey, at, from, to });
    }
  }
  return [...out.values()].sort((a, b) => a.at.localeCompare(b.at));
}

const ms = (v: unknown): number => {
  const iso = toIso(v);
  return iso ? Date.parse(iso) : Number.NaN;
};
/** The sprint ids a sprint-field change lists, such as "12, 13". */
const sprintIdsIn = (v: unknown): number[] =>
  typeof v === "string"
    ? v
        .split(",")
        .map((x) => Number(x.trim()))
        .filter((n) => Number.isInteger(n) && n > 0)
    : [];

/**
 * Whether a closed sprint ended clean. A ticket is committed when it was in the sprint at its start or is in it now.
 * Every committed ticket must still be in the sprint, and must have been done by the close. A ticket added and
 * removed again mid-sprint is not committed, so it does not count.
 */
export function closedClean(
  sprint: Sprint,
  issues: RawIssue[],
  histories: Map<string, RawHistory[]>,
  fields: Fields,
): boolean {
  if (sprint.state !== "closed" || !fields.sprint) return false;
  const startAt = ms(sprint.startAt);
  const completedAt = ms(sprint.completedAt);
  if (!Number.isFinite(startAt) || !Number.isFinite(completedAt)) return false;
  let committed = 0;
  for (const raw of issues) {
    const inNow = sprintsOf(raw, fields).some((s) => s.id === sprint.id);
    // The first sprint change after the start says what the ticket was in at the start.
    let change: { at: number; from: unknown } | null = null;
    let lastStatus = Number.NaN;
    for (const h of histories.get(raw.id) ?? []) {
      const at = ms(h.created);
      for (const i of h.items ?? []) {
        if (i.fieldId === fields.sprint && at > startAt && (!change || at < change.at)) change = { at, from: i.from };
        if ((i.fieldId ?? i.field) === "status" && Number.isFinite(at) && !(at <= lastStatus)) lastStatus = at;
      }
    }
    const created = ms(raw.fields.created);
    const inStart = change ? sprintIdsIn(change.from).includes(sprint.id) : inNow;
    if (!(created <= startAt && inStart) && !inNow) continue;
    committed++;
    if (!inNow || raw.fields.status?.statusCategory?.key !== "done") return false;
    const resolved = ms(raw.fields.resolutiondate);
    const doneAt = Number.isFinite(resolved) ? resolved : Number.isFinite(lastStatus) ? lastStatus : created;
    if (!(doneAt <= completedAt)) return false;
  }
  return committed > 0;
}

export function toUsers(users: (RawUser | null | undefined)[]): DirectoryUser[] {
  const out = new Map<string, DirectoryUser>();
  for (const u of users) {
    if (u?.accountId && (u.accountType ?? "atlassian") === "atlassian")
      out.set(u.accountId, { source: "jira", id: u.accountId, name: u.displayName ?? u.accountId });
  }
  return [...out.values()];
}

export function buildJql(projects: string[], historyDays: number, hasSprintField: boolean): string {
  const bad = projects.find((p) => !PROJECT_KEY.test(p));
  if (bad !== undefined) throw new SyncError("A project key is not valid. Check the keys in Settings.");
  if (!projects.length) throw new SyncError("Add at least one Jira project key in Settings.");
  const days = Math.max(1, Math.floor(historyDays));
  const sprint = hasSprintField ? " OR sprint in openSprints() OR sprint in futureSprints()" : "";
  return `project in (${projects.map((p) => `"${p.toUpperCase()}"`).join(", ")}) AND (updated >= -${days}d${sprint}) ORDER BY updated DESC`;
}

type Call = <T>(path: string, what: string, body?: unknown) => Promise<T>;

/** Authenticated JSON calls to one site. */
export function client(site: string, email: string, token: string, net: Net): Call {
  const auth = `Basic ${Buffer.from(`${email}:${token}`).toString("base64")}`;
  return <T>(path: string, what: string, body?: unknown) =>
    request<T>(
      net,
      `https://${site}${path}`,
      {
        method: body ? "POST" : "GET",
        headers: {
          Authorization: auth,
          Accept: "application/json",
          ...(body ? { "Content-Type": "application/json" } : {}),
        },
        body: body ? JSON.stringify(body) : undefined,
      },
      "Jira",
      what,
    );
}

/** Every issue the query matches, once each. */
async function searchIssues(call: Call, jql: string, fields: string[], what: string): Promise<RawIssue[]> {
  const out = new Map<string, RawIssue>();
  const seen = new Set<string>();
  for (let token: string | undefined; ; ) {
    const page: { issues?: RawIssue[]; nextPageToken?: string; isLast?: boolean } = await call(
      "/rest/api/3/search/jql",
      what,
      { jql, fields, maxResults: 100, nextPageToken: token },
    );
    for (const i of page.issues ?? []) out.set(i.id, i);
    token = page.nextPageToken;
    // isLast has been unreliable for some sites, so a repeated token also ends the loop.
    if (page.isLast || !token || seen.has(token)) return [...out.values()];
    seen.add(token);
  }
}

/** The board's sprints, or without a board the ones the issues mention. */
async function fetchSprints(call: Call, boardId: number | null, issues: RawIssue[], fields: Fields): Promise<Sprint[]> {
  const out = new Map<number, Sprint>();
  if (boardId === null) {
    for (const r of issues) for (const s of sprintsOf(r, fields)) out.set(s.id, s);
    return [...out.values()];
  }
  for (let startAt = 0; ; ) {
    const page: { values?: RawSprint[]; isLast?: boolean } = await call(
      `/rest/agile/1.0/board/${Math.trunc(boardId)}/sprint?startAt=${startAt}&maxResults=50`,
      `board ${boardId}`,
    );
    const values = page.values ?? [];
    for (const s of values.map(toSprint)) if (s) out.set(s.id, s);
    startAt += values.length;
    if (page.isLast !== false || !values.length) return [...out.values()];
  }
}

/** People who can be assigned in the projects. Empty without the "Browse users" permission. */
async function fetchAssignable(call: Call, projects: string[], what: string): Promise<RawUser[]> {
  const keys = encodeURIComponent(projects.map((p) => p.toUpperCase()).join(","));
  const out: RawUser[] = [];
  try {
    // Results are filtered after paging, so short or single empty pages do not mean the end.
    for (let startAt = 0, empty = 0; startAt < 1000 && empty < 2; startAt += 100) {
      const page = await call<RawUser[]>(
        `/rest/api/3/user/assignable/multiProjectSearch?projectKeys=${keys}&startAt=${startAt}&maxResults=100`,
        what,
      );
      out.push(...page);
      empty = page.length ? 0 : empty + 1;
    }
  } catch (e) {
    if (!(e instanceof SyncError) || e.status !== 403) throw e;
  }
  return out;
}

const EPIC_KEY = /^[A-Z][A-Z0-9_]*-\d+$/i;
const CHILD_FIELDS = ["summary", "status", "issuetype", "parent", "resolutiondate", "statuscategorychangedate"];

/**
 * The epics of the projects that are open or were updated in the window, and every child ticket of them. Children
 * are not limited by date or project, so the counts match Jira. Without an epic issue type there is nothing to read.
 */
async function fetchEpics(
  call: Call,
  projects: string[],
  historyDays: number,
  site: string,
  what: string,
): Promise<{ epics: Epic[]; epicTickets: EpicTicket[] }> {
  const types = await call<{ id: string; hierarchyLevel?: number }[]>("/rest/api/3/issuetype", what);
  const ids = types.filter((t) => t.hierarchyLevel === 1 && /^\d+$/.test(String(t.id))).map((t) => `"${t.id}"`);
  if (!ids.length) return { epics: [], epicTickets: [] };
  const days = Math.max(1, Math.floor(historyDays));
  const projectList = projects.map((p) => `"${p.toUpperCase()}"`).join(", ");
  const jql = `project in (${projectList}) AND issuetype in (${ids.join(", ")}) AND (statusCategory != Done OR updated >= -${days}d) ORDER BY key`;
  const found = (await searchIssues(call, jql, ["summary", "status", "issuetype"], what)).filter(
    (r) => isEpic(r) && EPIC_KEY.test(r.key),
  );
  const epics: Epic[] = found.map((r) => ({
    key: r.key,
    summary: r.fields.summary ?? "",
    statusCategory: toCategory(r.fields.status?.statusCategory?.key),
    url: `https://${site}/browse/${r.key}`,
  }));
  const known = new Set(epics.map((e) => e.key));
  const keys = [...known];
  const children = new Map<string, RawIssue>();
  for (let n = 0; n < keys.length; n += 100) {
    const batch = keys.slice(n, n + 100).map((k) => `"${k}"`);
    for (const c of await searchIssues(call, `parent in (${batch.join(", ")})`, CHILD_FIELDS, what))
      children.set(c.id, c);
  }
  const epicTickets = [...children.values()].flatMap((c): EpicTicket[] => {
    const epicKey = c.fields.parent?.key;
    if (!epicKey || !known.has(epicKey) || isEpic(c)) return [];
    const statusCategory = toCategory(c.fields.status?.statusCategory?.key);
    return [
      {
        key: c.key,
        epicKey,
        summary: c.fields.summary ?? "",
        status: c.fields.status?.name ?? "",
        statusCategory,
        // A done ticket without a resolution date was finished when its status category changed.
        finishedAt:
          statusCategory === "done"
            ? (toIso(c.fields.resolutiondate) ?? toIso(c.fields.statuscategorychangedate))
            : null,
        url: `https://${site}/browse/${c.key}`,
      },
    ];
  });
  return { epics, epicTickets };
}

export async function fetchJira(cfg: JiraConfig, net: Net): Promise<JiraData> {
  const site = normalizeJiraSite(cfg.site);
  if (!site) throw new SyncError("The Jira site must look like yourteam.atlassian.net.");
  if (!cfg.email || !isToken(cfg.token)) throw new SyncError("Add your Jira email and API token in Settings.");
  const call = client(site, cfg.email, cfg.token, net);
  const projectsLabel = `project ${cfg.projects.join(", ")}`;
  buildJql(cfg.projects, cfg.historyDays, false); // fail on bad keys before any request

  // Jira answers 401 on a bad token for this call, but some endpoints silently treat it as anonymous.
  await call("/rest/api/3/myself", "your account");
  const allFields = await call<{ id: string; name?: string; schema?: { custom?: string } }[]>(
    "/rest/api/3/field",
    "the field list",
  );
  const fields: Fields = { ...findFields(allFields), estimate: cfg.estimateField ?? null };
  const jql = buildJql(cfg.projects, cfg.historyDays, !!fields.sprint);
  const want = [
    "summary",
    "issuetype",
    "status",
    "assignee",
    "created",
    "resolutiondate",
    "updated",
    ...fields.points,
    ...(fields.sprint ? [fields.sprint] : []),
    ...(fields.estimate ? [fields.estimate] : []),
  ];

  const found = await searchIssues(call, jql, want, projectsLabel);
  const raw = found.filter((r) => !isEpic(r));
  const histories = await fetchHistories(call, raw, ["status", ...(fields.sprint ? [fields.sprint] : [])]);
  const sprints = await fetchSprints(call, cfg.boardId, raw, fields);
  const assignable = await fetchAssignable(call, cfg.projects, projectsLabel);
  const epicData = await fetchEpics(call, cfg.projects, cfg.historyDays, site, projectsLabel);

  return {
    ...epicData,
    issues: raw.map((r) => toIssue(r, fields, site)),
    transitions: raw.flatMap((r) => toTransitions(r.key, histories.get(r.id) ?? [])),
    // Every sprint gets the flag: the rows are saved with the columns of the first one.
    sprints: sprints.map((s) => ({ ...s, clean: closedClean(s, raw, histories, fields) })),
    users: toUsers([...raw.map((r) => r.fields.assignee), ...assignable]),
    fields: allFields
      .filter((f) => f.id.startsWith("customfield_") && f.name)
      .map((f) => ({ id: f.id, name: f.name ?? f.id })),
    estimateReadId: fields.estimate ?? null,
  };
}

type Histories = Map<string, RawHistory[]>;
const addHistory = (out: Histories, id: string, h: RawHistory[]) => out.set(id, [...(out.get(id) ?? []), ...h]);

async function bulkHistories(call: Call, issues: RawIssue[], fieldIds: string[]): Promise<Histories> {
  const out: Histories = new Map();
  for (let n = 0; n < issues.length; n += 1000) {
    const ids = issues.slice(n, n + 1000).map((i) => i.id);
    const seen = new Set<string>();
    for (let token: string | undefined; ; ) {
      const page: {
        issueChangeLogs?: { issueId: string; changeHistories?: RawHistory[] }[];
        nextPageToken?: string;
      } = await call("/rest/api/3/changelog/bulkfetch", "ticket history", {
        issueIdsOrKeys: ids,
        fieldIds,
        maxResults: 1000,
        nextPageToken: token,
      });
      for (const c of page.issueChangeLogs ?? []) addHistory(out, String(c.issueId), c.changeHistories ?? []);
      token = page.nextPageToken;
      if (!token || seen.has(token)) break;
      seen.add(token);
    }
  }
  return out;
}

async function historiesOneByOne(call: Call, issues: RawIssue[]): Promise<Histories> {
  const out: Histories = new Map();
  for (const issue of issues) {
    for (let startAt = 0; ; ) {
      const page: { values?: RawHistory[]; isLast?: boolean } = await call(
        `/rest/api/3/issue/${encodeURIComponent(issue.key)}/changelog?startAt=${startAt}&maxResults=100`,
        `history of ${issue.key}`,
      );
      const values = page.values ?? [];
      addHistory(out, issue.id, values);
      startAt += values.length;
      if (page.isLast !== false || !values.length) break;
    }
  }
  return out;
}

/** Status and sprint history per issue id: bulk endpoint, or issue by issue where the site does not offer it. */
async function fetchHistories(call: Call, issues: RawIssue[], fieldIds: string[]): Promise<Histories> {
  try {
    return await bulkHistories(call, issues, fieldIds);
  } catch (e) {
    if (!(e instanceof SyncError) || e.status !== 404) throw e;
    return historiesOneByOne(call, issues);
  }
}

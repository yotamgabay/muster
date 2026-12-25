import type { DirectoryUser, Issue, Sprint, Transition } from "../types";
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
}
export interface JiraData {
  issues: Issue[];
  transitions: Transition[];
  sprints: Sprint[];
  users: DirectoryUser[];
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
}
export interface RawIssue {
  id: string;
  key: string;
  fields: Record<string, any>;
}
export interface RawHistory {
  created?: string | number;
  items?: { field?: string; fieldId?: string; fromString?: unknown; toString?: unknown }[];
}
export interface Fields {
  points: string[];
  sprint: string | null;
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
  return { id: s.id, name: s.name ?? `Sprint ${s.id}`, state, startAt: toIso(s.startDate), endAt: toIso(s.endDate) };
}

/** The active sprint, else the next future one, else the last closed one. */
export function currentSprint(all: Sprint[]): Sprint | null {
  const by = (state: Sprint["state"], key: "startAt" | "endAt") =>
    all
      .filter((s) => s.state === state)
      .sort((a, b) => (a[key] ?? "9999").localeCompare(b[key] ?? "9999") || a.id - b.id);
  return by("active", "startAt")[0] ?? by("future", "startAt")[0] ?? by("closed", "endAt").at(-1) ?? null;
}

export function sprintsOf(raw: RawIssue, fields: Fields): Sprint[] {
  const v = fields.sprint ? raw.fields[fields.sprint] : null;
  return Array.isArray(v) ? v.map(toSprint).filter((s) => s !== null) : [];
}

export const isEpic = (raw: RawIssue) =>
  raw.fields.issuetype?.hierarchyLevel === 1 || raw.fields.issuetype?.name?.toLowerCase() === "epic";

export function toIssue(raw: RawIssue, fields: Fields, site: string): Issue {
  const f = raw.fields;
  const category = f.status?.statusCategory?.key;
  const points = fields.points.map((id) => f[id]).find((v) => typeof v === "number");
  return {
    key: raw.key,
    summary: f.summary ?? "",
    type: f.issuetype?.name ?? "",
    status: f.status?.name ?? "",
    statusCategory: category === "done" ? "done" : category === "indeterminate" ? "doing" : "todo",
    assigneeId: f.assignee?.accountId ?? null,
    points: points ?? null,
    createdAt: toIso(f.created) ?? new Date(0).toISOString(),
    resolvedAt: toIso(f.resolutiondate),
    sprintId: currentSprint(sprintsOf(raw, fields))?.id ?? null,
    url: `https://${site}/browse/${raw.key}`,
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

export async function fetchJira(cfg: JiraConfig, net: Net): Promise<JiraData> {
  const site = normalizeJiraSite(cfg.site);
  if (!site) throw new SyncError("The Jira site must look like yourteam.atlassian.net.");
  if (!cfg.email || !isToken(cfg.token)) throw new SyncError("Add your Jira email and API token in Settings.");
  const auth = `Basic ${Buffer.from(`${cfg.email}:${cfg.token}`).toString("base64")}`;
  const call = <T>(path: string, what: string, body?: unknown) =>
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
  const projectsLabel = `project ${cfg.projects.join(", ")}`;
  buildJql(cfg.projects, cfg.historyDays, false); // fail on bad keys before any request

  // Jira answers 401 on a bad token for this call, but some endpoints silently treat it as anonymous.
  await call("/rest/api/3/myself", "your account");
  const fields = findFields(await call("/rest/api/3/field", "the field list"));
  const jql = buildJql(cfg.projects, cfg.historyDays, !!fields.sprint);
  const want = [
    "summary",
    "issuetype",
    "status",
    "assignee",
    "created",
    "resolutiondate",
    ...fields.points,
    ...(fields.sprint ? [fields.sprint] : []),
  ];

  const raw = new Map<string, RawIssue>();
  const seen = new Set<string>();
  for (let token: string | undefined; ; ) {
    const page: { issues?: RawIssue[]; nextPageToken?: string; isLast?: boolean } = await call(
      "/rest/api/3/search/jql",
      projectsLabel,
      { jql, fields: want, maxResults: 100, nextPageToken: token },
    );
    for (const i of page.issues ?? []) if (!isEpic(i)) raw.set(i.id, i);
    token = page.nextPageToken;
    // isLast has been unreliable for some sites, so a repeated token also ends the loop.
    if (page.isLast || !token || seen.has(token)) break;
    seen.add(token);
  }

  const histories = await fetchHistories(call, [...raw.values()]);
  const issues = [...raw.values()].map((r) => toIssue(r, fields, site));
  const transitions = [...raw.values()].flatMap((r) => toTransitions(r.key, histories.get(r.id) ?? []));

  const sprints = new Map<number, Sprint>();
  if (cfg.boardId !== null) {
    for (let startAt = 0; ; ) {
      const page: { values?: RawSprint[]; isLast?: boolean } = await call(
        `/rest/agile/1.0/board/${Math.trunc(cfg.boardId)}/sprint?startAt=${startAt}&maxResults=50`,
        `board ${cfg.boardId}`,
      );
      const values = page.values ?? [];
      for (const s of values.map(toSprint)) if (s) sprints.set(s.id, s);
      startAt += values.length;
      if (page.isLast !== false || !values.length) break;
    }
  } else {
    for (const r of raw.values()) for (const s of sprintsOf(r, fields)) sprints.set(s.id, s);
  }

  // Assignable users is filtered after paging, so short or single empty pages do not mean the end.
  const people: RawUser[] = [...raw.values()].map((r) => r.fields.assignee);
  const keys = encodeURIComponent(cfg.projects.map((p) => p.toUpperCase()).join(","));
  try {
    for (let startAt = 0, empty = 0; startAt < 1000 && empty < 2; startAt += 100) {
      const page = await call<RawUser[]>(
        `/rest/api/3/user/assignable/multiProjectSearch?projectKeys=${keys}&startAt=${startAt}&maxResults=100`,
        projectsLabel,
      );
      people.push(...page);
      empty = page.length ? 0 : empty + 1;
    }
  } catch (e) {
    // Needs the "Browse users" permission; assignees still fill the directory without it.
    if (!(e instanceof SyncError) || e.status === 401) throw e;
  }

  return { issues, transitions, sprints: [...sprints.values()], users: toUsers(people) };
}

type Call = <T>(path: string, what: string, body?: unknown) => Promise<T>;

/** Full status history per issue id: bulk endpoint, or issue by issue where the site does not offer it. */
async function fetchHistories(call: Call, issues: RawIssue[]): Promise<Map<string, RawHistory[]>> {
  const out = new Map<string, RawHistory[]>();
  const add = (id: string, h: RawHistory[]) => out.set(id, [...(out.get(id) ?? []), ...h]);
  try {
    for (let n = 0; n < issues.length; n += 1000) {
      const ids = issues.slice(n, n + 1000).map((i) => i.id);
      const seen = new Set<string>();
      for (let token: string | undefined; ; ) {
        const page: {
          issueChangeLogs?: { issueId: string; changeHistories?: RawHistory[] }[];
          nextPageToken?: string;
        } = await call("/rest/api/3/changelog/bulkfetch", "issue history", {
          issueIdsOrKeys: ids,
          fieldIds: ["status"],
          maxResults: 1000,
          nextPageToken: token,
        });
        for (const c of page.issueChangeLogs ?? []) add(String(c.issueId), c.changeHistories ?? []);
        token = page.nextPageToken;
        if (!token || seen.has(token)) break;
        seen.add(token);
      }
    }
    return out;
  } catch (e) {
    if (!(e instanceof SyncError) || e.status !== 404) throw e;
  }
  out.clear();
  for (const issue of issues) {
    for (let startAt = 0; ; ) {
      const page: { values?: RawHistory[]; isLast?: boolean } = await call(
        `/rest/api/3/issue/${encodeURIComponent(issue.key)}/changelog?startAt=${startAt}&maxResults=100`,
        `history of ${issue.key}`,
      );
      const values = page.values ?? [];
      add(issue.id, values);
      startAt += values.length;
      if (page.isLast !== false || !values.length) break;
    }
  }
  return out;
}

import type { DirectoryUser, PullActivity, PullRequest, ReviewState, Settings } from "../types";
import { ghFetch } from "./gh";
import { isToken, type Net, request, SECONDARY_LIMIT, SyncError } from "./http";
import { githubGraphqlUrl, normalizeGithubHost, normalizeRepo, PROJECT_KEY } from "./validate";

export interface GithubAccess {
  host: string;
  auth: Settings["githubAuth"];
  token: string;
}
export interface GithubConfig extends GithubAccess {
  repos: string[];
  jiraProjects: string[];
  historyDays: number;
}
export interface GithubData {
  pulls: PullRequest[];
  users: DirectoryUser[];
  activity: PullActivity[];
  /** Pull requests whose review activity could not be read. */
  unread: number;
  /** Why the first unread activity could not be read; safe to show (a `SyncError` message). */
  unreadReason: string | null;
}

export interface RawActor {
  __typename?: string;
  login: string;
}
export interface RawReview {
  submittedAt: string | null;
  state: string;
  author: RawActor | null;
}
interface Page<T> {
  pageInfo: { hasNextPage: boolean; endCursor: string | null };
  nodes: T[];
}
export interface RawPull {
  id?: string;
  number: number;
  title: string;
  body: string | null;
  url: string;
  headRefName: string;
  createdAt: string;
  updatedAt: string;
  mergedAt: string | null;
  closedAt: string | null;
  additions: number;
  deletions: number;
  isDraft: boolean;
  author: RawActor | null;
  reviews: Page<RawReview>;
}

const REVIEWS_SEL = "submittedAt state author { __typename login }";
const REVIEWS = `pageInfo { hasNextPage endCursor } nodes { ${REVIEWS_SEL} }`;
const PULLS = `query($owner: String!, $name: String!, $cursor: String) {
  repository(owner: $owner, name: $name) {
    pullRequests(first: 50, after: $cursor, orderBy: { field: UPDATED_AT, direction: DESC }) {
      pageInfo { hasNextPage endCursor }
      nodes { id number title body url headRefName createdAt updatedAt mergedAt closedAt additions deletions isDraft
        author { __typename login } reviews(first: 50) { ${REVIEWS} } }
    }
  }
}`;

/** A requested reviewer or comment author. Teams have no login; they are skipped. */
type Reviewer = { __typename?: string; login?: string } | null;
interface RawEvent {
  __typename: string;
  createdAt: string;
  requestedReviewer?: Reviewer;
}
interface RawComment {
  author: Reviewer;
  createdAt: string;
  pullRequestReview?: { state: string } | null;
}
interface RawContext {
  __typename?: string;
  conclusion?: string | null;
  completedAt?: string | null;
  state?: string;
  createdAt?: string | null;
}
interface RawThread {
  id: string;
  comments: Page<RawComment>;
}
interface RawCommit {
  commit: {
    committedDate: string;
    statusCheckRollup?: { id: string; state: string; contexts: Page<RawContext> } | null;
  };
}
export interface RawDetail {
  id: string;
  timelineItems: Page<RawEvent>;
  comments: Page<RawComment>;
  reviewThreads: Page<RawThread>;
  commits: Page<RawCommit>;
  files?: Page<RawFile> | null;
}
interface RawFile {
  path: string;
  additions: number;
  deletions: number;
}

/** Review activity. Every connection is read in full with morePages(), check contexts included. */
const PAGE = "pageInfo { hasNextPage endCursor }";
const ACTOR = "__typename ... on User { login } ... on Mannequin { login }";
const TIMELINE_TYPES =
  "[REVIEW_REQUESTED_EVENT, REVIEW_REQUEST_REMOVED_EVENT, READY_FOR_REVIEW_EVENT, CONVERT_TO_DRAFT_EVENT]";
const COMMENT_SEL = `author { __typename login } createdAt`;
const THREAD_COMMENT_SEL = `${COMMENT_SEL} pullRequestReview { state }`;
const THREAD_SEL = `id comments(first: 30) { ${PAGE} nodes { ${THREAD_COMMENT_SEL} } }`;
const CONTEXT_SEL = "__typename ... on CheckRun { conclusion completedAt } ... on StatusContext { state createdAt }";
const commitSel = (checks: boolean) =>
  `commit { committedDate ${
    checks ? `statusCheckRollup { id state contexts(first: 50) { ${PAGE} nodes { ${CONTEXT_SEL} } } }` : ""
  } }`;
const FILE_SEL = "path additions deletions";
const TIMELINE_SEL = `__typename ... on ReviewRequestedEvent { createdAt requestedReviewer { ${ACTOR} } } ... on ReviewRequestRemovedEvent { createdAt requestedReviewer { ${ACTOR} } } ... on ReadyForReviewEvent { createdAt } ... on ConvertToDraftEvent { createdAt }`;

const detailQuery = (checks: boolean) => `query($ids: [ID!]!) { nodes(ids: $ids) { ... on PullRequest { id
  timelineItems(first: 100, itemTypes: ${TIMELINE_TYPES}) { ${PAGE} nodes { ${TIMELINE_SEL} } }
  comments(first: 100) { ${PAGE} nodes { ${COMMENT_SEL} } }
  reviewThreads(first: 50) { ${PAGE} nodes { ${THREAD_SEL} } }
  commits(first: 100) { ${PAGE} nodes { ${commitSel(checks)} } }
  files(first: 100) { ${PAGE} nodes { ${FILE_SEL} } }
} } }`;

/** Next pages of one connection, by node id. Returns every node, the first page included. */
const pageQuery = (type: string, field: string, extra: string, sel: string) =>
  `query($id: ID!, $cursor: String) { node(id: $id) { ... on ${type} { page: ${field}(first: 100, after: $cursor${extra ? `, ${extra}` : ""}) { ${PAGE} nodes { ${sel} } } } } }`;

export const isBot = (a: RawActor | null) => !!a && (a.__typename === "Bot" || a.login.endsWith("[bot]"));

/** Branch first, then title, then body. With project keys set, only those match, in any case. */
export function findIssueKey(texts: (string | null | undefined)[], projects: string[]): string | null {
  const keys = projects.filter((p) => PROJECT_KEY.test(p));
  const re = keys.length
    ? new RegExp(`(?<![A-Za-z0-9])(${keys.join("|")})-(\\d+)(?![A-Za-z0-9])`, "i")
    : /(?<![A-Za-z0-9_])([A-Z][A-Z0-9_]+)-(\d+)(?![A-Za-z0-9])/; // upper case only, or "utf-8" would match
  for (const t of texts) {
    const m = t ? re.exec(t) : null;
    const [, key, number] = m ?? [];
    if (key) return `${key.toUpperCase()}-${number}`;
  }
  return null;
}

const toIso = (v: string) => new Date(v).toISOString();
const toIsoOrNull = (v: string | null) => (v ? toIso(v) : null);

/** Earliest submitted review by a person other than the author. */
export function firstReviewAt(author: string, reviews: RawReview[]): string | null {
  const times = reviews
    .flatMap((r) => {
      const counts =
        r.state !== "PENDING" && !isBot(r.author) && r.author?.login.toLowerCase() !== author.toLowerCase();
      return counts && r.submittedAt ? [toIso(r.submittedAt)] : [];
    })
    .sort();
  return times[0] ?? null;
}

/** null for pull requests by bots or deleted accounts. */
export function toPull(repo: string, p: RawPull, reviews: RawReview[], projects: string[]): PullRequest | null {
  if (!p.author || isBot(p.author)) return null;
  return {
    id: `${repo}#${p.number}`,
    repo,
    number: p.number,
    title: p.title,
    author: p.author.login,
    createdAt: toIso(p.createdAt),
    firstReviewAt: firstReviewAt(p.author.login, reviews),
    mergedAt: toIsoOrNull(p.mergedAt),
    closedAt: toIsoOrNull(p.closedAt),
    additions: p.additions,
    deletions: p.deletions,
    draft: p.isDraft === true,
    issueKey: findIssueKey([p.headRefName, p.title, p.body], projects),
    url: p.url,
  };
}

/** Login of a person who counts: not a team, not a bot, not deleted. */
const who = (a: Reviewer | undefined): string | null => {
  if (!a?.login) return null;
  return isBot({ __typename: a.__typename, login: a.login }) ? null : a.login;
};

const REVIEW_STATES: Record<string, ReviewState> = {
  APPROVED: "approved",
  CHANGES_REQUESTED: "changes",
  COMMENTED: "commented",
  DISMISSED: "dismissed",
};
const FAILING_CONCLUSIONS = ["ACTION_REQUIRED", "CANCELLED", "ERROR", "FAILURE", "STARTUP_FAILURE", "TIMED_OUT"];
const FAILING_STATES = ["ERROR", "FAILURE"];

/** The check result of one commit and when it was known. Times are the context times, the commit time as fallback. */
function commitChecks(c: RawCommit["commit"]): Pick<PullActivity["commits"][number], "checks" | "checkedAt" | "runs"> {
  const rollup = c.statusCheckRollup;
  if (!rollup) return { checks: null, checkedAt: null };
  const times = (contexts: RawContext[]) =>
    contexts.flatMap((x) => {
      const t = x.__typename === "CheckRun" ? x.completedAt : x.createdAt;
      return t ? [toIso(t)] : [];
    });
  const failing = rollup.contexts.nodes.filter((x) =>
    x.__typename === "CheckRun"
      ? FAILING_CONCLUSIONS.includes(x.conclusion ?? "")
      : FAILING_STATES.includes(x.state ?? ""),
  );
  const running = rollup.contexts.nodes.filter((x) =>
    x.__typename === "CheckRun" ? !x.conclusion : x.state === "PENDING" || x.state === "EXPECTED",
  ).length;
  const passed = rollup.contexts.nodes.length - failing.length - running;
  const runs = { passed, failed: failing.length, running };
  const at = toIso(c.committedDate);
  if (rollup.state === "SUCCESS") {
    const all = times(rollup.contexts.nodes).sort();
    return { checks: "passed", checkedAt: all.at(-1) ?? at, runs };
  }
  if (rollup.state === "FAILURE" || rollup.state === "ERROR") {
    return { checks: "failed", checkedAt: times(failing).sort()[0] ?? at, runs };
  }
  return { checks: null, checkedAt: null, runs };
}

/** Review activity of one pull request. Bots, teams, null actors and PENDING reviews are left out. */
export function toActivity(pullId: string, raw: RawDetail, reviews: RawReview[]): PullActivity {
  const requests: PullActivity["requests"] = [];
  const redrafts: { from: string; to: string | null }[] = [];
  let readyAt: string | null = null;
  let firstReadyAt: string | null = null;
  let seenDraft = false;
  const events = [...raw.timelineItems.nodes].sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  for (const ev of events) {
    const at = toIso(ev.createdAt);
    if (ev.__typename === "ReadyForReviewEvent") {
      // Only a ready event that comes first means the pull request was opened as a draft.
      if (!seenDraft) firstReadyAt = at;
      seenDraft = true;
      readyAt = at;
      const open = redrafts.at(-1);
      if (open && open.to === null) open.to = at;
      continue;
    }
    if (ev.__typename === "ConvertToDraftEvent") {
      seenDraft = true;
      redrafts.push({ from: at, to: null });
      continue;
    }
    const reviewer = who(ev.requestedReviewer);
    if (!reviewer) continue;
    const same = (r: { reviewer: string }) => r.reviewer.toLowerCase() === reviewer.toLowerCase();
    if (ev.__typename === "ReviewRequestedEvent") requests.push({ reviewer, at, removedAt: null });
    else if (ev.__typename === "ReviewRequestRemovedEvent") {
      const open = requests.findLast((r) => same(r) && !r.removedAt);
      if (open) open.removedAt = at;
    }
  }

  const reviewList = reviews.flatMap((r) => {
    const author = who(r.author);
    const state = REVIEW_STATES[r.state];
    return author && state && r.submittedAt ? [{ author, state, at: toIso(r.submittedAt) }] : [];
  });

  const comments: PullActivity["comments"] = [
    ...raw.comments.nodes.flatMap((c) => {
      const author = who(c.author);
      return author ? [{ author, at: toIso(c.createdAt), kind: "issue" as const }] : [];
    }),
    ...raw.reviewThreads.nodes.flatMap((t) =>
      t.comments.nodes.flatMap((c) => {
        const author = who(c.author);
        if (!author || c.pullRequestReview?.state === "PENDING") return [];
        return [{ author, at: toIso(c.createdAt), kind: "review" as const }];
      }),
    ),
  ].sort((a, b) => a.at.localeCompare(b.at));

  const commits = raw.commits.nodes
    .map(({ commit }) => ({ at: toIso(commit.committedDate), ...commitChecks(commit) }))
    .sort((a, b) => a.at.localeCompare(b.at));

  const files = raw.files?.nodes
    .map((f) => ({ path: f.path, lines: f.additions + f.deletions }))
    .sort((a, b) => b.lines - a.lines)
    .slice(0, 3);

  return { pullId, readyAt, firstReadyAt, redrafts, requests, reviews: reviewList, comments, commits, files };
}

/** How to reach a host: through the GitHub CLI, or directly with a token. */
export function githubNet(host: string, auth: GithubAccess["auth"]): Net {
  if (auth === "cli") {
    return {
      fetch: ghFetch(host),
      hints: {
        unreachable: "Check your network or VPN and try again.",
        rejected: `GitHub rejected the CLI's sign-in. Run "gh auth login --hostname ${host}" again.`,
        sso: `Your organisation uses single sign-on. Run "gh auth refresh --hostname ${host}" and authorise the organisation.`,
      },
    };
  }
  return {
    fetch,
    hints: {
      unreachable: "Check your network or VPN and try again.",
      sso: `Your organisation uses single sign-on. Authorise the token for it in your token settings on ${host}.`,
      certificate: `This app does not trust the certificate of ${host}. Choose the GitHub CLI option, which uses this computer's certificates.`,
    },
  };
}

type Graphql = <T>(query: string, variables: object, what: string) => Promise<T>;
type GraphqlError = { type?: string; message?: string; extensions?: { saml_failure?: boolean } };

/** GraphQL's own permission refusal. An HTTP 403 is not one: rate limits and single sign-on answer with it too. */
class Refused extends SyncError {}

function client(cfg: GithubAccess, net: Net): Graphql {
  const host = normalizeGithubHost(cfg.host);
  if (!host) throw new SyncError("The GitHub host is not valid. Check it in Settings.");
  const cli = cfg.auth === "cli";
  if (!cli && !isToken(cfg.token)) throw new SyncError("Add a GitHub token in Settings.");
  return async <T>(query: string, variables: object, what: string): Promise<T> => {
    const res = await request<{ data?: T; errors?: GraphqlError[] }>(
      net,
      githubGraphqlUrl(host),
      {
        method: "POST",
        headers: {
          ...(cli ? {} : { Authorization: `Bearer ${cfg.token}` }),
          "Content-Type": "application/json",
          "User-Agent": "muster",
        },
        body: JSON.stringify({ query, variables }),
      },
      "GitHub",
      what,
    );
    // GraphQL reports most failures with status 200. The server's text is not repeated.
    if (res.errors?.length || !res.data) {
      if (net.hints?.sso && res.errors?.some((e) => e.extensions?.saml_failure || /\bSAML\b/.test(e.message ?? "")))
        throw new SyncError(net.hints.sso, 403);
      const types = res.errors?.map((e) => e.type) ?? [];
      if (
        types.includes("RATE_LIMITED") ||
        types.includes("RATE_LIMIT") ||
        res.errors?.some((e) => SECONDARY_LIMIT.test(e.message ?? ""))
      )
        throw new SyncError(`GitHub rate limit reached while reading ${what}. Try again later.`);
      const denied = `No access to ${what} in GitHub. Check the name and your permissions.`;
      if (types.includes("FORBIDDEN")) throw new Refused(denied, 403);
      if (types.includes("NOT_FOUND")) throw new SyncError(denied, 403);
      throw new SyncError(`GitHub could not answer the query for ${what}. Try again later.`);
    }
    return res.data;
  };
}

const CAN_READ = `query($owner: String!, $name: String!) { repository(owner: $owner, name: $name) { pullRequests(first: 1) { totalCount } } }`;

/** Confirms that the sign-in works and can read each repository, and returns the account's login. */
export async function checkGithub(cfg: GithubAccess, net: Net, repos: string[] = []): Promise<string> {
  const graphql = client(cfg, net);
  const data = await graphql<{ viewer: { login: string } }>("query { viewer { login } }", {}, "your account");
  for (const repo of repos) {
    const [owner, name] = repo.split("/");
    const got = await graphql<{ repository: unknown }>(CAN_READ, { owner, name }, `repository ${repo}`);
    if (!got.repository)
      throw new SyncError(`No access to repository ${repo} in GitHub. Check the name and your permissions.`, 404);
  }
  return data.viewer.login;
}

/** Every review page of a pull request. */
async function allReviews(graphql: Graphql, pull: RawPull, what: string): Promise<RawReview[]> {
  return morePages(graphql, pull.id ?? "", "PullRequest", "reviews", "", REVIEWS_SEL, pull.reviews, what);
}

/** Reads the rest of a connection by node id. The first page is already in `first`. */
async function morePages<T>(
  graphql: Graphql,
  id: string,
  type: string,
  field: string,
  extra: string,
  sel: string,
  first: Page<T>,
  what: string,
): Promise<T[]> {
  const nodes = [...first.nodes];
  const query = pageQuery(type, field, extra, sel);
  for (let info = first.pageInfo; info.hasNextPage; ) {
    const res: { node: { page: Page<T> } | null } = await graphql(query, { id, cursor: info.endCursor }, what);
    if (!res.node) throw new SyncError(`GitHub could not answer the query for ${what}. Try again later.`);
    nodes.push(...res.node.page.nodes);
    info = res.node.page.pageInfo;
  }
  return nodes;
}

/** A pull request kept in the list, with what its activity needs. */
interface Read {
  gid: string;
  pullId: string;
  reviews: RawReview[];
}

/** Reads every connection of one batch of pull requests in full. The error itself when it could not. */
async function readBatch(
  graphql: Graphql,
  what: string,
  batch: Read[],
  checks: boolean,
): Promise<PullActivity[] | SyncError> {
  const byId = new Map(batch.map((b) => [b.gid, b]));
  try {
    const res: { nodes: (RawDetail | null)[] | null } = await graphql(
      detailQuery(checks),
      { ids: batch.map((b) => b.gid) },
      what,
    );
    if (!res.nodes) throw new SyncError(`GitHub could not answer the query for ${what}. Try again later.`);
    const out: PullActivity[] = [];
    for (const raw of res.nodes) {
      const read = raw && byId.get(raw.id);
      if (!raw || !read) continue;
      const id = raw.id;
      raw.timelineItems.nodes = await morePages(
        graphql,
        id,
        "PullRequest",
        "timelineItems",
        `itemTypes: ${TIMELINE_TYPES}`,
        TIMELINE_SEL,
        raw.timelineItems,
        what,
      );
      raw.comments.nodes = await morePages(graphql, id, "PullRequest", "comments", "", COMMENT_SEL, raw.comments, what);
      raw.commits.nodes = await morePages(
        graphql,
        id,
        "PullRequest",
        "commits",
        "",
        commitSel(checks),
        raw.commits,
        what,
      );
      for (const { commit } of raw.commits.nodes) {
        const rollup = commit.statusCheckRollup;
        if (rollup)
          rollup.contexts.nodes = await morePages(
            graphql,
            rollup.id,
            "StatusCheckRollup",
            "contexts",
            "",
            CONTEXT_SEL,
            rollup.contexts,
            what,
          );
      }
      raw.reviewThreads.nodes = await morePages(
        graphql,
        id,
        "PullRequest",
        "reviewThreads",
        "",
        THREAD_SEL,
        raw.reviewThreads,
        what,
      );
      for (const t of raw.reviewThreads.nodes)
        t.comments.nodes = await morePages(
          graphql,
          t.id,
          "PullRequestReviewThread",
          "comments",
          "",
          THREAD_COMMENT_SEL,
          t.comments,
          what,
        );
      if (raw.files)
        raw.files.nodes = await morePages(graphql, id, "PullRequest", "files", "", FILE_SEL, raw.files, what);
      out.push(toActivity(read.pullId, raw, read.reviews));
    }
    return out;
  } catch (e) {
    if (e instanceof SyncError) return e;
    throw e;
  }
}

/** Activity for one repository's pull requests, in batches of ten. After a failure the rest stay unread. */
async function readActivity(
  graphql: Graphql,
  repo: string,
  reads: Read[],
): Promise<{ activity: PullActivity[]; unread: number; unreadReason: string | null }> {
  const what = `repository ${repo}`;
  const activity: PullActivity[] = [];
  let checks = true;
  let unreadReason: string | null = null;
  for (let i = 0; i < reads.length; i += 10) {
    const batch = reads.slice(i, i + 10);
    let got = await readBatch(graphql, what, batch, checks);
    if (got instanceof Refused && checks) {
      // The token may lack the Checks permission: read the rest without check results.
      checks = false;
      got = await readBatch(graphql, what, batch, checks);
    }
    if (got instanceof SyncError) {
      unreadReason = got.message;
      break;
    }
    activity.push(...got);
  }
  return { activity, unread: reads.length - activity.length, unreadReason };
}

/** Pull requests of one repository updated since the cutoff, newest first, with their review activity. */
async function fetchRepo(
  graphql: Graphql,
  repo: string,
  cutoff: number,
  projects: string[],
): Promise<{ pulls: PullRequest[]; activity: PullActivity[]; unread: number; unreadReason: string | null }> {
  const [owner, name] = repo.split("/");
  const what = `repository ${repo}`;
  const pulls: PullRequest[] = [];
  const reads: Read[] = [];
  for (let cursor: string | null = null; ; ) {
    const data: { repository: { pullRequests: Page<RawPull> } | null } = await graphql(
      PULLS,
      { owner, name, cursor },
      what,
    );
    if (!data.repository)
      throw new SyncError(`No access to ${what} in GitHub. Check the name and your permissions.`, 404);
    const page: Page<RawPull> = data.repository.pullRequests;
    let old = false;
    for (const p of page.nodes) {
      if (Date.parse(p.updatedAt) < cutoff) {
        old = true;
        break;
      }
      if (!p.author || isBot(p.author)) continue;
      const reviews = await allReviews(graphql, p, what);
      const pull = toPull(repo, p, reviews, projects);
      if (pull && p.id) {
        pulls.push(pull);
        reads.push({ gid: p.id, pullId: pull.id, reviews });
      }
    }
    if (old || !page.pageInfo.hasNextPage) break;
    cursor = page.pageInfo.endCursor;
  }
  return { pulls, ...(await readActivity(graphql, repo, reads)) };
}

export async function fetchGithub(cfg: GithubConfig, net: Net, now = new Date()): Promise<GithubData> {
  const graphql = client(cfg, net);
  if (!cfg.repos.length) throw new SyncError("Add at least one repository in Settings.");

  const cutoff = now.getTime() - cfg.historyDays * 864e5;
  const pulls = new Map<string, PullRequest>();
  const activity = new Map<string, PullActivity>();
  let unread = 0;
  let unreadReason: string | null = null;
  for (const entry of cfg.repos) {
    const repo = normalizeRepo(entry, cfg.host);
    if (!repo) throw new SyncError("A repository is not in owner/repo form. Check the list in Settings.");
    const got = await fetchRepo(graphql, repo, cutoff, cfg.jiraProjects);
    for (const pull of got.pulls) pulls.set(pull.id, pull);
    for (const a of got.activity) activity.set(a.pullId, a);
    unread += got.unread;
    unreadReason ??= got.unreadReason;
  }
  const authors = [...new Set([...pulls.values()].map((p) => p.author))];
  return {
    pulls: [...pulls.values()],
    users: authors.map((a) => ({ source: "github" as const, id: a, name: a })),
    activity: [...activity.values()],
    unread,
    unreadReason,
  };
}

import type { DirectoryUser, PullRequest } from "../types";
import { request, SyncError, isToken, type Net } from "./http";
import { normalizeRepo, PROJECT_KEY } from "./validate";

export interface GithubConfig { token: string; repos: string[]; jiraProjects: string[]; historyDays: number }
export interface GithubData { pulls: PullRequest[]; users: DirectoryUser[] }

export interface RawActor { __typename?: string; login: string }
export interface RawReview { submittedAt: string | null; state: string; author: RawActor | null }
interface Page<T> { pageInfo: { hasNextPage: boolean; endCursor: string | null }; nodes: T[] }
export interface RawPull {
  id?: string; number: number; title: string; body: string | null; url: string; headRefName: string;
  createdAt: string; updatedAt: string; mergedAt: string | null; closedAt: string | null;
  additions: number; deletions: number; author: RawActor | null; reviews: Page<RawReview>;
}

const REVIEWS = `pageInfo { hasNextPage endCursor } nodes { submittedAt state author { __typename login } }`;
const PULLS = `query($owner: String!, $name: String!, $cursor: String) {
  repository(owner: $owner, name: $name) {
    pullRequests(first: 50, after: $cursor, orderBy: { field: UPDATED_AT, direction: DESC }) {
      pageInfo { hasNextPage endCursor }
      nodes { id number title body url headRefName createdAt updatedAt mergedAt closedAt additions deletions
        author { __typename login } reviews(first: 50) { ${REVIEWS} } }
    }
  }
}`;
const MORE_REVIEWS = `query($id: ID!, $cursor: String) { node(id: $id) { ... on PullRequest { reviews(first: 100, after: $cursor) { ${REVIEWS} } } } }`;

export const isBot = (a: RawActor | null) => !!a && (a.__typename === "Bot" || a.login.endsWith("[bot]"));

/** Branch first, then title, then body. With project keys set, only those match, in any case. */
export function findIssueKey(texts: (string | null | undefined)[], projects: string[]): string | null {
  const keys = projects.filter((p) => PROJECT_KEY.test(p));
  const re = keys.length
    ? new RegExp(`(?<![A-Za-z0-9])(${keys.join("|")})-(\\d+)(?![A-Za-z0-9])`, "i")
    : /(?<![A-Za-z0-9_])([A-Z][A-Z0-9_]+)-(\d+)(?![A-Za-z0-9])/; // upper case only, or "utf-8" would match
  for (const t of texts) {
    const m = t ? re.exec(t) : null;
    if (m) return `${m[1]!.toUpperCase()}-${m[2]}`;
  }
  return null;
}

/** Earliest submitted review by a person other than the author. */
export function firstReviewAt(author: string, reviews: RawReview[]): string | null {
  const times = reviews
    .filter((r) => r.state !== "PENDING" && r.submittedAt && !isBot(r.author) && r.author?.login.toLowerCase() !== author.toLowerCase())
    .map((r) => new Date(r.submittedAt!).toISOString())
    .sort();
  return times[0] ?? null;
}

const iso = (v: string | null) => (v ? new Date(v).toISOString() : null);

/** null for pull requests by bots or deleted accounts. */
export function toPull(repo: string, p: RawPull, reviews: RawReview[], projects: string[]): PullRequest | null {
  if (!p.author || isBot(p.author)) return null;
  return {
    id: `${repo}#${p.number}`, repo, number: p.number, title: p.title, author: p.author.login,
    createdAt: iso(p.createdAt)!, firstReviewAt: firstReviewAt(p.author.login, reviews),
    mergedAt: iso(p.mergedAt), closedAt: iso(p.closedAt), additions: p.additions, deletions: p.deletions,
    issueKey: findIssueKey([p.headRefName, p.title, p.body], projects), url: p.url,
  };
}

export async function fetchGithub(cfg: GithubConfig, net: Net, now = new Date()): Promise<GithubData> {
  if (!isToken(cfg.token)) throw new SyncError("Add a GitHub token in Settings.");
  if (!cfg.repos.length) throw new SyncError("Add at least one repository in Settings.");

  async function graphql<T>(query: string, variables: object, what: string): Promise<T> {
    const res = await request<{ data?: T; errors?: { type?: string }[] }>(net, "https://api.github.com/graphql", {
      method: "POST",
      headers: { Authorization: `Bearer ${cfg.token}`, "Content-Type": "application/json", "User-Agent": "muster" },
      body: JSON.stringify({ query, variables }),
    }, "GitHub", what);
    // GraphQL reports most failures with status 200. The server's text is not repeated.
    if (res.errors?.length || !res.data) {
      const types = res.errors?.map((e) => e.type) ?? [];
      if (types.includes("RATE_LIMITED") || types.includes("RATE_LIMIT")) throw new SyncError(`GitHub rate limit reached while reading ${what}. Try again later.`);
      if (types.includes("NOT_FOUND") || types.includes("FORBIDDEN")) throw new SyncError(`No access to ${what} in GitHub. Check the name and the token's permissions.`, 403);
      throw new SyncError(`GitHub could not answer the query for ${what}.`);
    }
    return res.data;
  }

  const cutoff = now.getTime() - cfg.historyDays * 864e5;
  const pulls = new Map<string, PullRequest>();
  for (const entry of cfg.repos) {
    const repo = normalizeRepo(entry);
    if (!repo) throw new SyncError("A repository is not in owner/repo form. Check the list in Settings.");
    const [owner, name] = repo.split("/") as [string, string];
    const what = `repository ${repo}`;
    for (let cursor: string | null = null; ;) {
      const data: { repository: { pullRequests: Page<RawPull> } | null } = await graphql(PULLS, { owner, name, cursor }, what);
      if (!data.repository) throw new SyncError(`No access to ${what} in GitHub. Check the name and the token's permissions.`, 404);
      const page: Page<RawPull> = data.repository.pullRequests;
      let older = false;
      for (const p of page.nodes) {
        if (Date.parse(p.updatedAt) < cutoff) { older = true; break; }
        if (!p.author || isBot(p.author)) continue;
        let reviews = p.reviews.nodes;
        // Rare: the first page holds only the author's or bots' reviews.
        for (let info = p.reviews.pageInfo; info.hasNextPage && !firstReviewAt(p.author.login, reviews);) {
          const more: { node: { reviews: Page<RawReview> } } = await graphql(MORE_REVIEWS, { id: p.id, cursor: info.endCursor }, what);
          reviews = reviews.concat(more.node.reviews.nodes);
          info = more.node.reviews.pageInfo;
        }
        const pull = toPull(repo, p, reviews, cfg.jiraProjects);
        if (pull) pulls.set(pull.id, pull);
      }
      if (older || !page.pageInfo.hasNextPage) break;
      cursor = page.pageInfo.endCursor;
    }
  }
  const authors = [...new Set([...pulls.values()].map((p) => p.author))];
  return { pulls: [...pulls.values()], users: authors.map((a) => ({ source: "github" as const, id: a, name: a })) };
}

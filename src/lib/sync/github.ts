import type { DirectoryUser, PullRequest, Settings } from "../types";
import { ghFetch } from "./gh";
import { isToken, type Net, request, SyncError } from "./http";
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

const REVIEWS = `pageInfo { hasNextPage endCursor } nodes { submittedAt state author { __typename login } }`;
const PULLS = `query($owner: String!, $name: String!, $cursor: String) {
  repository(owner: $owner, name: $name) {
    pullRequests(first: 50, after: $cursor, orderBy: { field: UPDATED_AT, direction: DESC }) {
      pageInfo { hasNextPage endCursor }
      nodes { id number title body url headRefName createdAt updatedAt mergedAt closedAt additions deletions isDraft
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
      if (types.includes("RATE_LIMITED") || types.includes("RATE_LIMIT"))
        throw new SyncError(`GitHub rate limit reached while reading ${what}. Try again later.`);
      if (types.includes("NOT_FOUND") || types.includes("FORBIDDEN"))
        throw new SyncError(`No access to ${what} in GitHub. Check the name and your permissions.`, 403);
      throw new SyncError(`GitHub could not answer the query for ${what}.`);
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

/** Follows extra review pages only until a review by someone else turns up. Rarely needed. */
async function allReviews(graphql: Graphql, pull: RawPull, author: string, what: string): Promise<RawReview[]> {
  let reviews = pull.reviews.nodes;
  for (let info = pull.reviews.pageInfo; info.hasNextPage && !firstReviewAt(author, reviews); ) {
    const more: { node: { reviews: Page<RawReview> } } = await graphql(
      MORE_REVIEWS,
      { id: pull.id, cursor: info.endCursor },
      what,
    );
    reviews = reviews.concat(more.node.reviews.nodes);
    info = more.node.reviews.pageInfo;
  }
  return reviews;
}

/** Pull requests of one repository updated since the cutoff, newest first. */
async function fetchRepo(graphql: Graphql, repo: string, cutoff: number, projects: string[]): Promise<PullRequest[]> {
  const [owner, name] = repo.split("/");
  const what = `repository ${repo}`;
  const out: PullRequest[] = [];
  for (let cursor: string | null = null; ; ) {
    const data: { repository: { pullRequests: Page<RawPull> } | null } = await graphql(
      PULLS,
      { owner, name, cursor },
      what,
    );
    if (!data.repository)
      throw new SyncError(`No access to ${what} in GitHub. Check the name and your permissions.`, 404);
    const page: Page<RawPull> = data.repository.pullRequests;
    for (const p of page.nodes) {
      if (Date.parse(p.updatedAt) < cutoff) return out;
      if (!p.author || isBot(p.author)) continue;
      const pull = toPull(repo, p, await allReviews(graphql, p, p.author.login, what), projects);
      if (pull) out.push(pull);
    }
    if (!page.pageInfo.hasNextPage) return out;
    cursor = page.pageInfo.endCursor;
  }
}

export async function fetchGithub(cfg: GithubConfig, net: Net, now = new Date()): Promise<GithubData> {
  const graphql = client(cfg, net);
  if (!cfg.repos.length) throw new SyncError("Add at least one repository in Settings.");

  const cutoff = now.getTime() - cfg.historyDays * 864e5;
  const pulls = new Map<string, PullRequest>();
  for (const entry of cfg.repos) {
    const repo = normalizeRepo(entry, cfg.host);
    if (!repo) throw new SyncError("A repository is not in owner/repo form. Check the list in Settings.");
    for (const pull of await fetchRepo(graphql, repo, cutoff, cfg.jiraProjects)) pulls.set(pull.id, pull);
  }
  const authors = [...new Set([...pulls.values()].map((p) => p.author))];
  return { pulls: [...pulls.values()], users: authors.map((a) => ({ source: "github" as const, id: a, name: a })) };
}

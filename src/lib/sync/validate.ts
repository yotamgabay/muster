/** Input rules shared by the settings actions and the sync, so stored values are checked twice. */
export const PROJECT_KEY = /^[A-Z][A-Z0-9_]+$/i;

/** Returns the bare hostname, or null unless it is an https Jira Cloud site. */
export function normalizeJiraSite(input: string): string | null {
  const raw = input.trim();
  if (!raw || /[\s\\]/.test(raw)) return null;
  let u: URL;
  try {
    u = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(raw) ? raw : `https://${raw}`);
  } catch {
    return null;
  }
  if (u.protocol !== "https:" || u.username || u.password || u.port) return null;
  return /^[a-z0-9][a-z0-9-]*\.(atlassian\.net|jira\.com)$/.test(u.hostname) ? u.hostname : null;
}

/**
 * The GitHub server's bare hostname, from what was typed or a pasted https address. null for
 * anything else: ports, sign-in details, IP addresses, localhost or single-word names.
 */
export function normalizeGithubHost(input: string): string | null {
  const m = /^(?:https:\/\/([a-z0-9.-]+)(?:[/?#][^\s\\]*)?|([a-z0-9.-]+))$/i.exec(input.trim());
  const host = (m?.[1] ?? m?.[2] ?? "").toLowerCase();
  const labels = host.split(".");
  if (host.length > 253 || labels.length < 2 || !labels.every((l) => /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/.test(l)))
    return null;
  // A real top-level name starts with a letter, which rules out every way of writing an IP address.
  const top = labels.at(-1) ?? "";
  if (!/^[a-z]/.test(top) || top === "localhost") return null;
  if (host === "www.github.com" || host === "api.github.com") return "github.com";
  return host.endsWith(".ghe.com") ? host.replace(/^api\./, "") : host;
}

export function githubGraphqlUrl(host: string): string {
  if (host === "github.com") return "https://api.github.com/graphql";
  return host.endsWith(".ghe.com") ? `https://api.${host}/graphql` : `https://${host}/api/graphql`;
}

/** Accepts "owner/repo" or a repository address on the configured host. */
export function normalizeRepo(input: string, host = "github.com"): string | null {
  let s = input.trim();
  const prefix = `https://${host}/`;
  if (s.toLowerCase().startsWith(prefix)) s = s.slice(prefix.length);
  s = s.replace(/\/$/, "").replace(/\.git$/i, "");
  // Underscores appear in the account names of company-managed users.
  const m = /^[A-Za-z0-9][A-Za-z0-9_-]{0,38}\/([A-Za-z0-9._-]{1,100})$/.exec(s);
  return m && m[1] !== "." && m[1] !== ".." ? s : null;
}

/**
 * The address of a LiteLLM proxy, without the /v1 that is added to every call. It often runs inside a
 * company network, so plain http, ports and bare names are fine here.
 */
export function normalizeLlmUrl(input: string): string | null {
  const raw = input.trim();
  if (!raw || raw.length > 300 || /[\s\\]/.test(raw)) return null;
  let u: URL;
  try {
    u = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(raw) ? raw : `https://${raw}`);
  } catch {
    return null;
  }
  if (!/^https?:$/.test(u.protocol) || !u.hostname || u.username || u.password || u.search || u.hash) return null;
  const path = u.pathname
    .replace(/\/+$/, "")
    .replace(/\/v1(\/(models|chat\/completions))?$/i, "")
    .replace(/\/ui$/i, "");
  return u.origin + path;
}

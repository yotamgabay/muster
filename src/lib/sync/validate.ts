/** Input rules shared by the settings actions and the sync, so stored values are checked twice. */
export const PROJECT_KEY = /^[A-Z][A-Z0-9_]+$/i;

/** Returns the bare hostname, or null unless it is an https Jira Cloud site. */
export function normalizeJiraSite(input: string): string | null {
  const raw = input.trim();
  if (!raw || /[\s\\]/.test(raw)) return null;
  let u: URL;
  try { u = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(raw) ? raw : `https://${raw}`); } catch { return null; }
  if (u.protocol !== "https:" || u.username || u.password || u.port) return null;
  return /^[a-z0-9][a-z0-9-]*\.(atlassian\.net|jira\.com)$/.test(u.hostname) ? u.hostname : null;
}

/** Accepts "owner/repo" or a github.com URL. */
export function normalizeRepo(input: string): string | null {
  const s = input.trim().replace(/^https:\/\/github\.com\//i, "").replace(/\/$/, "").replace(/\.git$/i, "");
  const m = /^[A-Za-z0-9][A-Za-z0-9-]{0,38}\/([A-Za-z0-9._-]{1,100})$/.exec(s);
  return m && m[1] !== "." && m[1] !== ".." ? s : null;
}

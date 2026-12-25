/** Walks through a running app the way a visitor would and writes down what each page says. */

const MAX_PAGES = 15;
const MAX_TEXT = 6_000;

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', nbsp: " ", "#x27": "'", "#39": "'" };
const decode = (s: string) => s.replace(/&(#?\w+);/g, (whole, name: string) => ENTITIES[name] ?? whole);
const words = (html: string) =>
  decode(html.replace(/<[^>]+>/g, " "))
    .replace(/\s+/g, " ")
    .trim();

/** Page text in reading order. Headings, links, buttons and fields stay recognisable. */
export function readable(html: string): string {
  const body = /<body[^>]*>([\s\S]*)<\/body>/i.exec(html)?.[1] ?? html;
  const marked = body
    .replace(/<(script|style|svg|template|noscript)\b[\s\S]*?<\/\1>/gi, "")
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/<h([1-6])\b[^>]*>([\s\S]*?)<\/h\1>/gi, (_, n, t) => `\n${"#".repeat(Number(n))} ${words(t)}\n`)
    .replace(/<button\b[^>]*>([\s\S]*?)<\/button>/gi, (_, t) => ` [Button: ${words(t)}] `)
    .replace(/<a\b[^>]*>([\s\S]*?)<\/a>/gi, (_, t) => ` [Link: ${words(t)}] `)
    .replace(/<(input|select|textarea)\b[^>]*>/gi, " [Field] ")
    .replace(/<\/?(p|div|li|tr|section|summary|details|dd|dt|ul|label|header|nav|main)\b[^>]*>/gi, "\n");
  return decode(marked.replace(/<[^>]+>/g, " "))
    .split("\n")
    .map((l) => l.replace(/\s+/g, " ").trim())
    .filter(Boolean)
    .join("\n");
}

/** Plain links only, on the same address. Nothing is submitted. */
export function linksOf(html: string, page: URL): string[] {
  return [...html.matchAll(/<a\b[^>]*\bhref="([^"]+)"/gi)].flatMap(([, href]) => {
    const url = URL.parse(decode(href ?? ""), page);
    if (!url || url.origin !== page.origin || /log-?out|sign-?out|delete/i.test(url.pathname)) return [];
    url.hash = "";
    return [url.href];
  });
}

const LOCAL = new Set(["localhost", "127.0.0.1", "[::1]"]);

/** Null when the app cannot be reached. Only apps on this computer are visited. */
export async function tour(address: string, signal: AbortSignal): Promise<string | null> {
  const first = URL.parse(address);
  if (first?.protocol !== "http:" || !LOCAL.has(first.hostname)) return null;
  const queue = [first.href];
  const pages: string[] = [];
  for (const href of queue) {
    if (pages.length >= MAX_PAGES) break;
    try {
      const r = await fetch(href, {
        redirect: "error",
        signal: AbortSignal.any([signal, AbortSignal.timeout(20_000)]),
      });
      if (!r.ok || !r.headers.get("content-type")?.includes("text/html")) continue;
      const html = await r.text();
      const url = new URL(href);
      pages.push(`## Page ${url.pathname}${url.search}\n\n${readable(html).slice(0, MAX_TEXT)}`);
      for (const link of linksOf(html, url)) if (!queue.includes(link)) queue.push(link);
    } catch {
      // A page that does not load is left out. If none do, the caller hears about it.
    }
  }
  return pages.length ? pages.join("\n\n") : null;
}

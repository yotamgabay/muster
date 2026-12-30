import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { LanguageSwitch } from "@/components/lang-switch";
import { Nav } from "@/components/nav";
import { type SidebarPerson, SidebarTeam } from "@/components/sidebar-team";
import { StringsProvider } from "@/components/strings";
import { ThemeSwitch } from "@/components/theme-switch";
import { LANG_COOKIE, LANGS, langDir, parseLang } from "@/lib/lang";
import { en } from "@/strings/en";
import { he } from "@/strings/he";

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");

const nav = vi.hoisted(() => ({ path: "/" }));
vi.mock("next/navigation", () => ({
  usePathname: () => nav.path,
  useRouter: () => ({ refresh: () => {} }),
}));

const HREFS = ["/", "/meetings", "/reviews", "/team", "/knowledge", "/settings"];
const hrefs = (html: string) => [...html.matchAll(/<a [^>]*href="([^"]+)"/g)].map((m) => m[1]);

describe("parseLang and langDir", () => {
  it("reads English for no cookie or an unknown value, and Hebrew for he", () => {
    expect(parseLang(undefined)).toBe("en");
    expect(parseLang("")).toBe("en");
    expect(parseLang("fr")).toBe("en");
    expect(parseLang("he")).toBe("he");
  });

  it("lays Hebrew out right to left and English left to right", () => {
    expect(langDir("he")).toBe("rtl");
    expect(langDir("en")).toBe("ltr");
  });

  it("keeps the cookie name and the two languages", () => {
    expect(LANG_COOKIE).toBe("troop_lang");
    expect(LANGS).toEqual(["en", "he"]);
  });
});

describe("layout", () => {
  it("sets lang and dir on the html element from the cookie, and wraps the body in the string provider", () => {
    const layout = read("../src/app/layout.tsx");
    expect(layout).toContain("parseLang(jar.get(LANG_COOKIE)?.value)");
    expect(layout).toContain("<html");
    expect(layout).toContain("lang={lang}");
    expect(layout).toContain("dir={langDir(lang)}");
    expect(layout).toContain("<StringsProvider lang={lang}>");
    expect(layout).toContain("<LanguageSwitch lang={lang}");
  });

  it("stacks the Dark mode row above the language row", () => {
    const layout = read("../src/app/layout.tsx");
    const row = layout.indexOf('className="flex flex-col gap-0.5"');
    expect(row).toBeGreaterThan(-1);
    expect(layout.indexOf("<ThemeSwitch")).toBeGreaterThan(row);
    expect(layout.indexOf("<LanguageSwitch")).toBeGreaterThan(layout.indexOf("<ThemeSwitch"));
  });

  it("keeps the desktop sidebar frame: padding, then sticky, top and height classes, all applied", () => {
    const layout = read("../src/app/layout.tsx");
    expect(layout).toContain("pb-4 min-[901px]:sticky min-[901px]:top-0 min-[901px]:h-dvh min-[901px]:w-[216px]");
  });
});

describe("LanguageSwitch", () => {
  it("names the other language in its own script, with that language's lang attribute", () => {
    const fromEnglish = renderToStaticMarkup(createElement(LanguageSwitch, { lang: "en" as const }));
    expect(fromEnglish).toMatch(/<button[^>]*lang="he"[^>]*>עברית<\/button>/);
    const fromHebrew = renderToStaticMarkup(createElement(LanguageSwitch, { lang: "he" as const }));
    expect(fromHebrew).toMatch(/<button[^>]*lang="en"[^>]*>English<\/button>/);
  });

  it("writes the cookie, updates lang and dir on the root, and refreshes instead of reloading", () => {
    const src = read("../src/components/lang-switch.tsx");
    expect(src).toContain(`\`\${LANG_COOKIE}=\${other}; path=/;`);
    expect(src).toContain("document.documentElement.lang = other");
    expect(src).toContain("document.documentElement.dir = langDir(other)");
    expect(src).toContain("router.refresh()");
    expect(src).not.toContain("location.reload");
  });
});

describe("string files", () => {
  /** Every key path of an object, with the kind of value found there. */
  const leaves = (obj: Record<string, unknown>, prefix = ""): Map<string, string> => {
    const out = new Map<string, string>();
    for (const [k, v] of Object.entries(obj)) {
      const path = prefix ? `${prefix}.${k}` : k;
      // Keyed by the English message itself, so only Hebrew has entries. settings-v2.test.ts and settings-updates-he.test.ts check them.
      if (path === "settings.messages" || path === "update.messages") continue;
      if (v && typeof v === "object") {
        for (const [p, kind] of leaves(v as Record<string, unknown>, path)) out.set(p, kind);
      } else {
        out.set(path, typeof v);
      }
    }
    return out;
  };

  it("have the same keys in English and Hebrew", () => {
    const e = leaves(en);
    const h = leaves(he);
    expect([...h.keys()].sort()).toEqual([...e.keys()].sort());
    for (const [path, kind] of e) expect(h.get(path), path).toBe(kind);
  });

  it("have no empty value in either language", () => {
    for (const file of [en, he] as Record<string, unknown>[]) {
      for (const [path, kind] of leaves(file)) {
        if (kind === "function") continue;
        const text = path.split(".").reduce<unknown>((o, k) => (o as Record<string, unknown>)[k], file);
        expect(String(text).trim(), path).not.toBe("");
      }
    }
    // Functions for values with numbers: called with sample numbers, they still give words.
    expect(he.update.downloadingPct(50, 10, 20).trim()).not.toBe("");
    expect(en.update.downloadingPct(50, 10, 20).trim()).not.toBe("");
    expect(he.update.failedWhile("בבדיקה").trim()).not.toBe("");
    expect(en.update.failedWhile("checking").trim()).not.toBe("");
  });
});

describe("Hebrew sidebar", () => {
  const hebrew = (node: ReturnType<typeof createElement>) =>
    renderToStaticMarkup(createElement(StringsProvider, { lang: "he" as const }, node));

  it("renders the nav in Hebrew and keeps every link", () => {
    nav.path = "/";
    const html = hebrew(createElement(Nav));
    for (const word of ["היום", "פגישות", "סקירות", "צוות", "ידע", "הגדרות"]) expect(html).toContain(word);
    expect(html).not.toContain(">Today<");
    expect(hrefs(html)).toEqual(HREFS);
  });

  it("renders the team heading and the presence words in Hebrew, with names as stored", () => {
    const people: SidebarPerson[] = [
      { id: 1, name: "Dana Cohen", short: "Dana", status: "office", inCall: true },
      { id: 2, name: "Omer Levi", short: "Omer", status: "vacation" },
      { id: 3, name: "Yael Ben", short: "Yael", status: null },
    ];
    const html = hebrew(createElement(SidebarTeam, { people }));
    expect(html).toContain("הצוות");
    expect(html).toContain("בשיחה");
    expect(html).toContain("לא זמין");
    expect(html).toContain("לא סומן");
    expect(html).toContain(">Dana<");
    expect(html).toContain('href="/people/1"');
  });

  it("renders the Dark mode row in Hebrew", () => {
    const html = hebrew(createElement(ThemeSwitch, { initial: "system" as const }));
    for (const word of ["מצב כהה", 'title="אוטומטי"']) expect(html).toContain(word);
  });
});

describe("English without a provider", () => {
  it("renders today's English exactly as the English provider does", () => {
    nav.path = "/";
    const bare = renderToStaticMarkup(createElement(Nav));
    const english = renderToStaticMarkup(createElement(StringsProvider, { lang: "en" as const }, createElement(Nav)));
    expect(bare).toBe(english);
    expect(bare).toContain(">Today<");
    expect(bare).toContain('aria-label="Main"');
  });
});

describe("time runs left to right", () => {
  it("marks the column charts, the trend plot, the roll-call table and the meeting timeline as LTR", () => {
    expect(read("../src/components/charts.tsx")).toContain('<ol dir="ltr"');
    expect(read("../src/components/review-charts.tsx")).toContain('<ol dir="ltr"');
    const trend = read("../src/components/trend-chart.tsx");
    expect(trend.indexOf('dir="ltr"')).toBeLessThan(trend.indexOf('role="slider"'));
    expect(read("../src/app/presence/roll-call.tsx")).toContain('dir="ltr"');
    expect(read("../src/app/meetings/[id]/timeline.tsx")).toContain('<div dir="ltr"');
  });

  it("lets the tab arrows follow the direction, and the drawer slide in from its own side", () => {
    expect(read("../src/components/tabs.tsx")).toContain('document.documentElement.dir === "rtl"');
    const css = read("../src/app/globals.css");
    expect(css).toContain('[dir="rtl"] .drawer[open]');
    expect(css).toContain("@keyframes drawer-in-rtl");
  });
});

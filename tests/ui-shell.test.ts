import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { ConnectionCard } from "@/app/settings/card";
import { LastSyncLine } from "@/app/settings/connections";
import { Dialog } from "@/components/dialog";
import { Nav } from "@/components/nav";
import { ShellProvider } from "@/components/shell-context";
import { nextTab, pickTab, Tabs } from "@/components/tabs";
import { Initials, PageHead } from "@/components/ui";

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");

const nav = vi.hoisted(() => ({ search: "", path: "/" }));
vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams(nav.search),
  usePathname: () => nav.path,
}));

describe("pickTab and nextTab", () => {
  const ids = ["a", "b", "c"];
  it("picks the tab named in the URL, or the first for a missing or unknown name", () => {
    expect(pickTab(ids, null)).toBe("a");
    expect(pickTab(ids, "b")).toBe("b");
    expect(pickTab(ids, "zzz")).toBe("a");
    expect(pickTab(ids, "")).toBe("a");
  });
  it("opens the initial tab when the URL names none, and a known URL tab wins over it", () => {
    expect(pickTab(ids, null, "b")).toBe("b");
    expect(pickTab(ids, "c", "b")).toBe("c");
    expect(pickTab(ids, null, "zzz")).toBe("a");
  });
  it("moves with the arrows, wrapping at both ends, and Home and End jump", () => {
    expect(nextTab(ids, "a", "ArrowRight")).toBe("b");
    expect(nextTab(ids, "c", "ArrowRight")).toBe("a");
    expect(nextTab(ids, "a", "ArrowLeft")).toBe("c");
    expect(nextTab(ids, "b", "ArrowLeft")).toBe("a");
    expect(nextTab(ids, "b", "Home")).toBe("a");
    expect(nextTab(ids, "b", "End")).toBe("c");
  });
  it("ignores other keys", () => {
    expect(nextTab(ids, "a", "Enter")).toBeNull();
    expect(nextTab(ids, "a", "Tab")).toBeNull();
  });
});

describe("Tabs", () => {
  const tabs = [
    { id: "connections", label: "Connections", content: createElement("p", null, "ALPHA-PANEL") },
    { id: "meetings", label: "Meetings", content: createElement("p", null, "BETA-PANEL") },
    { id: "workflow", label: "Workflow", content: createElement("p", null, "GAMMA-PANEL") },
    { id: "data", label: "Data", content: createElement("p", null, "DELTA-PANEL") },
  ];
  const render = (search: string) => {
    nav.search = search;
    return renderToStaticMarkup(createElement(Tabs, { label: "Settings sections", tabs }));
  };
  const tag = (html: string, pattern: RegExp) => html.match(pattern)?.[0] ?? "";

  it("selects the tab named in the URL and shows only its panel", () => {
    const html = render("tab=workflow");
    expect(tag(html, /<button[^>]*id="tab-workflow"[^>]*>/)).toContain('aria-selected="true"');
    expect(tag(html, /<button[^>]*id="tab-connections"[^>]*>/)).toContain('aria-selected="false"');
    expect(tag(html, /<div[^>]*id="panel-workflow"[^>]*>/)).not.toContain('hidden=""');
    for (const id of ["connections", "meetings", "data"]) {
      expect(tag(html, new RegExp(`<div[^>]*id="panel-${id}"[^>]*>`))).toContain('hidden=""');
    }
  });

  it("keeps every panel's contents in the markup", () => {
    const html = render("tab=workflow");
    for (const text of ["ALPHA-PANEL", "BETA-PANEL", "GAMMA-PANEL", "DELTA-PANEL"]) {
      expect(html).toContain(text);
    }
  });

  it("falls back to the first tab for an unknown name", () => {
    const html = render("tab=nope");
    expect(tag(html, /<button[^>]*id="tab-connections"[^>]*>/)).toContain('aria-selected="true"');
    expect(tag(html, /<div[^>]*id="panel-connections"[^>]*>/)).not.toContain('hidden=""');
  });
});

describe("Dialog", () => {
  const render = (open: boolean) =>
    renderToStaticMarkup(
      createElement(Dialog, { open, onClose: () => {}, title: "GitHub" }, createElement("p", null, "FORM-CONTENT")),
    );

  it("is a native dialog whose title labels a Close button", () => {
    const html = render(true);
    const labelled = html.match(/<dialog[^>]*aria-labelledby="([^"]+)"/)?.[1];
    expect(labelled).toBeTruthy();
    expect(html).toContain(`<h2 id="${labelled}"`);
    expect(html).toContain(">GitHub</h2>");
    expect(html).toMatch(/<button[^>]*aria-label="Close"/);
    expect(html).toContain("FORM-CONTENT");
  });

  it("leaves its children out while closed", () => {
    const html = render(false);
    expect(html).toContain("<dialog");
    expect(html).not.toContain("FORM-CONTENT");
  });

  it("opens with showModal and gives focus back to the opener", () => {
    const src = read("../src/components/dialog.tsx");
    expect(src).toContain("showModal()");
    expect(src).toContain("document.activeElement");
    expect(src).toContain("opener.current?.focus()");
  });

  it("only animates when reduced motion is not requested", () => {
    const css = read("../src/app/globals.css");
    for (const selector of [".dialog[open]", ".drawer[open]"]) {
      const at = css.indexOf(selector);
      expect(at).toBeGreaterThan(-1);
      expect(css.slice(css.lastIndexOf("@media", at), at)).toContain("prefers-reduced-motion: no-preference");
    }
  });
});

describe("ConnectionCard", () => {
  const render = (props: { connected: boolean; last?: { ok: boolean; at: string; message: string } | null }) =>
    renderToStaticMarkup(
      createElement(ConnectionCard, { name: "Jira", icon: null, ...props }, createElement("p", null, "FORM-INSIDE")),
    );

  it("shows Not connected and a set-up button, named by its aria-label", () => {
    const html = render({ connected: false });
    expect(html).toContain("Not connected");
    expect(html).toMatch(/<button[^>]*aria-label="Set up Jira"[^>]*>Set up<\/button>/);
    expect(html).not.toContain("Last sync");
    // The form stays mounted inside the closed dialog, so a sync still running survives closing it.
    expect(html).toMatch(/<dialog[^>]*>[\s\S]*FORM-INSIDE[\s\S]*<\/dialog>/);
  });

  it("shows Connected and Not synced yet before any sync", () => {
    const html = render({ connected: true, last: null });
    expect(html).toContain("Connected");
    expect(html).not.toContain("Not connected");
    expect(html).toContain("Not synced yet.");
    expect(html).toMatch(/<button[^>]*aria-label="Manage Jira"[^>]*>Manage<\/button>/);
  });

  it("shows the last sync time", () => {
    const html = render({ connected: true, last: { ok: true, at: "5 Jan, 10:00", message: "42 issues" } });
    expect(html).toContain("Last sync 5 Jan, 10:00");
    expect(html).not.toContain("failed.");
  });

  it("shows a failed sync in words", () => {
    const html = render({ connected: true, last: { ok: false, at: "5 Jan, 10:00", message: "Bad token" } });
    expect(html).toContain("failed.");
    expect(html).toContain("text-accent");
  });

  it("leaves out the sync line for a connection that does not sync", () => {
    const html = renderToStaticMarkup(
      createElement(ConnectionCard, { name: "LiteLLM", icon: null, connected: true }, createElement("p", null, "x")),
    );
    expect(html).not.toContain("Last sync");
    expect(html).not.toContain("Not synced yet.");
  });

  it("is one row of the list, its button at the end and the row free to wrap on a phone", () => {
    const html = renderToStaticMarkup(createElement(ConnectionCard, { name: "LiteLLM", icon: null, connected: false }));
    expect(html).toMatch(/^<li[^>]*class="[^"]*\bflex\b[^"]*\bflex-wrap\b[^"]*"/);
    expect(html).not.toContain("<section");
    expect(html).toMatch(/<button[^>]*class="[^"]*\bms-auto\b[^"]*"[^>]*>Set up<\/button>/);
  });
});

describe("LastSyncLine", () => {
  const failed = { ok: false, at: "5 Jan, 10:00", message: "Bad token" };
  const done = { ok: true, at: "5 Jan, 10:00", message: "42 issues" };
  const render = (last: { ok: boolean; at: string; message: string } | null, shown?: string) =>
    renderToStaticMarkup(createElement(LastSyncLine, { last, shown }));
  const text = (html: string) => html.replace(/<[^>]+>/g, "");

  it("leaves the message out of a failed sync the status line already shows", () => {
    const html = render(failed, "Bad token");
    expect(text(html)).toBe("Last sync 5 Jan, 10:00: failed. ");
    expect(html).toContain("failed.");
    expect(html).not.toContain("Bad token");
  });

  it("shows the message of a failed sync when the status line shows nothing", () => {
    const html = render(failed);
    expect(html).toContain("failed.");
    expect(text(html)).toBe("Last sync 5 Jan, 10:00: failed. Bad token");
  });

  it("keeps the message of a failed sync when the status line shows another", () => {
    expect(text(render(failed, "Something else"))).toBe("Last sync 5 Jan, 10:00: failed. Bad token");
  });

  it("leaves the message out of a successful sync the status line already shows, with no stray colon", () => {
    expect(text(render(done, "42 issues"))).toBe("Last sync 5 Jan, 10:00");
  });

  it("shows the message of a successful sync when the status line shows nothing", () => {
    expect(text(render(done))).toBe("Last sync 5 Jan, 10:00: 42 issues");
  });

  it("says Not synced yet. with or without a status line", () => {
    expect(text(render(null))).toBe("Not synced yet.");
    expect(text(render(null, "42 issues"))).toBe("Not synced yet.");
  });
});

describe("Nav", () => {
  const links = (html: string) => html.split("<a ").slice(1);
  const hrefs = (html: string) => [...html.matchAll(/<a [^>]*href="([^"]+)"/g)].map((m) => m[1]);
  /** The hrefs of the links that carry aria-current, so the lit tabs. */
  const lit = (html: string) =>
    links(html)
      .filter((l) => l.includes("aria-current="))
      .map((l) => l.match(/href="([^"]+)"/)?.[1]);

  it("renders the five pages and Settings in order, each with an icon and a label, and no Presence", () => {
    nav.path = "/";
    const html = renderToStaticMarkup(createElement(Nav));
    expect(hrefs(html)).toEqual(["/", "/meetings", "/reviews", "/team", "/knowledge", "/settings"]);
    expect(html.match(/<svg[^>]*aria-hidden="true"/g)).toHaveLength(6);
    expect([...html.matchAll(/>([A-Za-z ]+)<\/a>/g)].map((m) => m[1])).toEqual([
      "Today",
      "Meetings",
      "Reviews",
      "Team",
      "Knowledge",
      "Settings",
    ]);
    expect(html).not.toContain("Presence");
  });

  it("puts the Ask Shlomi slot between Knowledge and Settings, and the badge after Meetings, outside its link", () => {
    nav.path = "/";
    const html = renderToStaticMarkup(
      createElement(Nav, {
        badge: createElement("span", null, "BADGE-HERE"),
        ask: createElement("button", { type: "button" }, "ASK-HERE"),
      }),
    );
    const at = (s: string) => html.indexOf(s);
    expect(at("/knowledge")).toBeLessThan(at("ASK-HERE"));
    expect(at("ASK-HERE")).toBeLessThan(at("/settings"));
    expect(at("/meetings")).toBeLessThan(at("BADGE-HERE"));
    expect(at("BADGE-HERE")).toBeLessThan(at("/reviews"));
    expect(html.slice(at("/meetings"), at("BADGE-HERE"))).toContain("</a>");
  });

  it("puts the Meetings link and the badge in one row, and Reviews outside that row", () => {
    nav.path = "/";
    const html = renderToStaticMarkup(createElement(Nav, { badge: createElement("span", null, "BADGE-HERE") }));
    const at = (s: string) => html.indexOf(s);
    const rowStart = html.lastIndexOf("<div", at("/meetings"));
    const rowEnd = html.indexOf("</div>", at("BADGE-HERE"));
    expect(html.slice(rowStart, at("/meetings"))).toContain('class="flex items-center"');
    expect(html.slice(rowStart, at("BADGE-HERE"))).not.toContain("</div>");
    expect(rowEnd).toBeGreaterThan(at("BADGE-HERE"));
    expect(at("/reviews")).toBeGreaterThan(rowEnd);
    const meetingsTag = html.slice(html.lastIndexOf("<a ", at("/meetings")), html.indexOf(">", at("/meetings")));
    expect(meetingsTag).toContain("flex-1");
  });

  it("colours the lit link with the accent only, not the dim text colour", () => {
    nav.path = "/reviews";
    const html = renderToStaticMarkup(createElement(Nav));
    const lit = links(html).find((l) => l.includes('aria-current="page"')) ?? "";
    const cls = lit.match(/class="([^"]*)"/)?.[1] ?? "";
    expect(cls).toContain("text-brand");
    expect(cls).not.toContain("text-side-dim");
    expect(cls).not.toContain("hover:bg-sel/55");
  });

  it("shows no badge and no ask slot when none is given", () => {
    nav.path = "/";
    const html = renderToStaticMarkup(createElement(Nav));
    expect(links(html)).toHaveLength(6);
    expect(html).not.toContain("BADGE");
  });

  it("lights the right tab on each page", () => {
    const expected: Record<string, string[]> = {
      "/": ["/"],
      "/standup": ["/"],
      "/team": ["/team"],
      "/people/1": ["/team"],
      "/flow": ["/team"],
      "/presence": ["/team"],
      "/settings": ["/settings"],
    };
    for (const [path, tabs] of Object.entries(expected)) {
      nav.path = path;
      expect(lit(renderToStaticMarkup(createElement(Nav))), path).toEqual(tabs);
    }
  });

  it("marks Team as a section, not the page, on /flow and /presence", () => {
    for (const path of ["/flow", "/presence"]) {
      nav.path = path;
      const html = renderToStaticMarkup(createElement(Nav));
      expect(html).not.toContain('aria-current="page"');
      expect(html.match(/aria-current="true"/g)).toHaveLength(1);
    }
  });

  it("marks Team as the page on /team and on a person page", () => {
    for (const path of ["/team", "/people/1"]) {
      nav.path = path;
      const html = renderToStaticMarkup(createElement(Nav));
      expect(html.match(/aria-current="page"/g)).toHaveLength(1);
      expect(lit(html)).toEqual(["/team"]);
    }
  });
});

describe("PageHead", () => {
  it("renders one header bar with the title in an h1, the subtitle and the actions", () => {
    const actions = createElement("a", null, "ACTION-HERE");
    const html = renderToStaticMarkup(createElement(PageHead, { title: "Team", sub: "Pick a person.", actions }));
    expect(html.match(/<header/g)).toHaveLength(1);
    expect(html).toContain("min-h-14");
    expect(html).toContain("<h1");
    expect(html).toContain("<bdi>Team</bdi>");
    expect(html).toContain("Pick a person.");
    expect(html).toContain("ACTION-HERE");
  });

  it("shows only a switch link below the header on the sample team", () => {
    const head = createElement(PageHead, { title: "T" });
    const demo = renderToStaticMarkup(createElement(ShellProvider, { demo: true, team: [] }, head));
    expect(demo.match(/<a[^>]*href="\/settings"/g)).toHaveLength(1);
    expect(demo).toContain("Switch to your own data");
    expect(demo).not.toContain("sample team");
    expect(demo).not.toContain("You’re looking");
    expect(demo).not.toContain("<p");
    expect(demo.indexOf("</header>")).toBeLessThan(demo.indexOf("Switch to your own data"));

    const live = renderToStaticMarkup(createElement(ShellProvider, { demo: false, team: [] }, head));
    expect(live).not.toContain("Switch to your own data");
    expect(renderToStaticMarkup(head)).not.toContain("Switch to your own data");
  });
});

describe("Initials", () => {
  it("gives the same colour for the same name", () => {
    const colour = (name: string) =>
      renderToStaticMarkup(createElement(Initials, { name })).match(/background-color:([^;"]+)/)?.[1];
    expect(colour("Dana Cohen")).toBeTruthy();
    expect(colour("Dana Cohen")).toBe(colour("Dana Cohen"));
  });

  const render = (name: string, team: string[]) =>
    renderToStaticMarkup(createElement(ShellProvider, { demo: false, team }, createElement(Initials, { name })));
  const colour = (html: string) => html.match(/background-color:([^;"]+)/)?.[1];

  it("shows a namesake with a role or number as the member's own letter and colour", () => {
    const team = ["Eli Novak", "Dana"];
    const dana = render("Dana", team);
    for (const name of ["Dana (QA)", "Dana (2)", "Dana (QA (lead))"]) {
      const html = render(name, team);
      expect(html).toMatch(/>D<\/span>/);
      expect(colour(html)).toBe(colour(dana));
    }
  });

  it("keeps the own colour of a member whose name has brackets", () => {
    const team = ["Eli Novak", "Dana", "Dana (Ops)"];
    expect(colour(render("Dana (Ops)", team))).not.toBe(colour(render("Dana", team)));
  });
});

describe("settings and shell source", () => {
  it("splits Settings into the four tabs and keeps every form and panel", () => {
    const src = read("../src/app/settings/page.tsx");
    for (const id of ["connections", "meetings", "workflow", "data"]) {
      expect(src).toContain(`id: "${id}"`);
    }
    for (const name of [
      "JiraForm",
      "GithubForm",
      "LanguageModel",
      "WordsPanel",
      "DataPanel",
      "StagesForm",
      "WorkingWeek",
      "Holidays",
      "HistoryWindow",
      "LlmForm",
      "removeLlm",
    ]) {
      expect(src).toContain(name);
    }
  });

  it("runs on port 4747 and the README says so", () => {
    const pkg = JSON.parse(read("../package.json")) as { scripts: Record<string, string> };
    expect(pkg.scripts.dev).toContain("-p 4747");
    expect(pkg.scripts.start).toMatch(/-p 4747$/);
    expect(read("../README.md")).not.toContain(":3000");
  });

  it("shows the sample-team notice once, in the layout's context and not in the layout itself", () => {
    const layout = read("../src/app/layout.tsx");
    expect(layout).not.toContain("sample team");
    expect(layout).toContain("<ShellProvider");
  });

  it("empties the key field after a save stored it, so it is never sent again", () => {
    const src = read("../src/app/settings/form.tsx");
    expect(src).toContain("if (r.saved)");
    expect(src).toContain('namedItem("token")');
    expect(src).toContain('secret.value = ""');
  });

  it("keeps the Settings header a direct child of the main area, not inside a div", () => {
    const src = read("../src/app/settings/page.tsx");
    expect(src).not.toContain("<div key={mode}>");
    expect(src).toContain("<Fragment key={mode}>");
  });

  it("centres every cell of a team table row", () => {
    const src = read("../src/app/team/team-table.tsx");
    expect(src).toContain("cursor-pointer align-middle hover:bg-sel/50");
    expect(src).not.toContain("cursor-pointer align-top");
  });

  it("sends the old Sprint addresses to Today, not permanently", async () => {
    const { default: config } = await import("../next.config");
    const rules = await config.redirects?.();
    for (const source of ["/planner", "/planner/:path*", "/sprint", "/sprint/:path*"]) {
      expect(rules).toContainEqual({ source, destination: "/", permanent: false });
    }
  });

  it("builds a 216px sidebar beside the page, with no top bar left", () => {
    const layout = read("../src/app/layout.tsx");
    expect(layout).toContain("<aside");
    expect(layout).toContain("data-sidebar");
    expect(layout).toContain("min-[901px]:w-[216px]");
    expect(layout).toContain("min-[901px]:flex-row");
    expect(layout).not.toContain("data-topbar");
    expect(layout).not.toContain("<header");
    expect(layout).not.toContain("SettingsLink");
    expect(layout).not.toContain("224px");
    expect(layout).not.toContain("lg:grid");
  });

  it("builds the sidebar in the agreed order: wordmark, nav, team, then the bottom block, each once, before the page", () => {
    const layout = read("../src/app/layout.tsx");
    expect(layout).toContain("troop<span");
    expect(layout).toContain("aria-label={t.home}");
    expect(layout).not.toContain("Recent meetings");
    expect(layout).not.toContain("slice(0, 3)");
    expect(layout).not.toContain("href={`/meetings/");
    expect(layout).not.toContain("./meetings/shared");
    expect(layout).toContain("meetings={palette}");
    for (const part of [
      "<Nav",
      "<RecorderBadge",
      "<Palette",
      "<SidebarTeam",
      "<Listening",
      "<UpdateNotice",
      "<ThemeSwitch",
    ]) {
      expect(layout.split(part)).toHaveLength(2);
    }
    const at = (s: string) => layout.indexOf(s);
    expect(at("troop<span")).toBeLessThan(at("<Nav"));
    expect(at("<Nav")).toBeLessThan(at("<RecorderBadge"));
    expect(at("<RecorderBadge")).toBeLessThan(at("<Palette"));
    expect(at("<Palette")).toBeLessThan(at("<SidebarTeam"));
    expect(at("<SidebarTeam")).toBeLessThan(at("<Listening"));
    expect(at("<Listening")).toBeLessThan(at("<UpdateNotice"));
    expect(at("<UpdateNotice")).toBeLessThan(at("<ThemeSwitch"));
    expect(at("<ThemeSwitch")).toBeLessThan(at("<MainFrame"));
  });

  it("opens the update note upward from the sidebar, so it is not cut off at the bottom", () => {
    const src = read("../src/components/update.tsx");
    expect(src).toContain("start-0 bottom-full");
    expect(src).not.toContain("top-full");
  });

  it("gives the Data panel no note, only its title and the two buttons", () => {
    const src = read("../src/app/settings/page.tsx");
    expect(src).not.toContain('title="Data"');
    expect(src).not.toContain("kept apart");
    expect(src).toContain('["demo", "Sample team"]');
    expect(src).toContain('["live", "My own data"]');
    expect(src).toContain("aria-pressed={mode === m}");
    expect(src).toContain('<legend className="sr-only">Data shown</legend>');
  });
});

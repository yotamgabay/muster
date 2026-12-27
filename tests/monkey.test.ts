import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Monkey, MonkeyArt, MonkeyBubble, MonkeyProvider, MonkeySwitch } from "@/components/monkey";
import { PageHead } from "@/components/ui";
import {
  cheeredCookie,
  cheerFor,
  isMuted,
  MONKEY_SVG,
  MOVE_MS,
  type Mood,
  monkeyCookie,
  pickBubble,
  readCheered,
  readMuted,
  readSeen,
  seenCookie,
  startMoving,
  TIPS,
  type TipKey,
} from "@/lib/monkey";
import type { Sprint } from "@/lib/types";

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
const MOODS: Mood[] = ["idle", "alert", "point", "party", "sleep"];
const header = (html: string) => html.slice(html.indexOf("<header"), html.indexOf("</header>"));

describe("PageHead and the monkey", () => {
  it("puts one monkey last in the header, after the actions", () => {
    const html = renderToStaticMarkup(
      createElement(PageHead, { title: "Team", actions: createElement("a", null, "ACTION-HERE") }),
    );
    const h = header(html);
    expect(h.match(/class="monkey /g)).toHaveLength(1);
    expect(h.indexOf("ACTION-HERE")).toBeLessThan(h.indexOf('class="monkey'));
    expect(h).toMatch(/<\/button><\/div><\/div>$/);
  });

  it("still shows the one monkey, last in the header, with no actions", () => {
    const h = header(renderToStaticMarkup(createElement(PageHead, { title: "Team" })));
    expect(h.match(/class="monkey /g)).toHaveLength(1);
    expect(h).toMatch(/<\/button><\/div><\/div>$/);
  });
});

describe("the drawing", () => {
  it("is the approved sketch's SVG, character for character", () => {
    const sketch = read("../docs/monkey-design.md").match(/const SVG = `([^`]*)`;/)?.[1];
    expect(sketch).toBeTruthy();
    expect(MONKEY_SVG).toBe(sketch);
  });

  it("gives each of the five moods its class, with moving only when asked", () => {
    for (const mood of MOODS) {
      expect(renderToStaticMarkup(createElement(MonkeyArt, { mood, moving: false }))).toContain(
        `class="monkey ${mood}"`,
      );
      expect(renderToStaticMarkup(createElement(MonkeyArt, { mood, moving: true }))).toContain(
        `class="monkey ${mood} moving"`,
      );
    }
  });

  it("shows the sleeping monkey whatever the mood, while muted", () => {
    const html = renderToStaticMarkup(createElement(MonkeyProvider, { muted: true }, createElement(Monkey)));
    expect(html).toContain('class="monkey sleep"');
    expect(html).not.toMatch(/class="monkey (idle|alert|point|party)/);
  });
});

describe("the monkey CSS", () => {
  const css = read("../src/app/globals.css");
  const section = css.slice(css.indexOf("/* The monkey helper"));
  const mediaAt = section.indexOf("@media (prefers-reduced-motion: no-preference)");
  const keyframesAt = section.indexOf("@keyframes monkey-breathe");
  const still = section.slice(0, mediaAt);
  const gated = section.slice(mediaAt, keyframesAt);
  const rules = [...gated.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((m) => ({
    selector: (m[1] ?? "").trim(),
    body: m[2] ?? "",
  }));
  const animated = rules.filter((r) => /animation/.test(r.body));

  it("has the reduced-motion gate and keeps every animation inside it", () => {
    expect(mediaAt).toBeGreaterThan(0);
    expect(keyframesAt).toBeGreaterThan(mediaAt);
    expect(still).not.toMatch(/animation\s*[:-]/);
    expect(animated.length).toBeGreaterThan(10);
  });

  it("needs the moving class for every animation rule", () => {
    for (const rule of animated) {
      for (const sel of rule.selector.split(",")) expect(sel.trim()).toMatch(/^\.monkey\.moving/);
    }
  });

  it("scopes every drawing selector under .monkey, and prefixes its keyframes", () => {
    expect(section).not.toMatch(/(^|[\s,])\.(m|alert|point|party|sleep)\b/m);
    const names = [...section.matchAll(/@keyframes (\S+)/g)].map((m) => m[1]);
    expect(names.length).toBeGreaterThan(0);
    for (const name of names) expect(name).toMatch(/^monkey-/);
    for (const rule of animated) {
      for (const m of rule.body.matchAll(/animation:\s*(monkey-[\w]+)/g)) expect(names).toContain(m[1]);
    }
  });
});

describe("startMoving", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  function fakeDoc(hidden = false) {
    const listeners = new Set<() => void>();
    const doc = {
      hidden,
      listeners,
      addEventListener: (_type: "visibilitychange", fn: () => void) => void listeners.add(fn),
      removeEventListener: (_type: "visibilitychange", fn: () => void) => void listeners.delete(fn),
      hide() {
        doc.hidden = true;
        for (const fn of [...listeners]) fn();
      },
    };
    return doc;
  }

  it("moves for MOVE_MS, which is five seconds, then stops", () => {
    const set = vi.fn();
    startMoving(fakeDoc(), set, MOVE_MS);
    expect(set).toHaveBeenLastCalledWith(true);
    vi.advanceTimersByTime(MOVE_MS - 1);
    expect(set).toHaveBeenLastCalledWith(true);
    vi.advanceTimersByTime(1);
    expect(set).toHaveBeenLastCalledWith(false);
    expect(MOVE_MS).toBe(5000);
  });

  it("stops at once when the page is hidden, and the timer then does nothing", () => {
    const doc = fakeDoc();
    const set = vi.fn();
    startMoving(doc, set, MOVE_MS);
    doc.hide();
    expect(set).toHaveBeenLastCalledWith(false);
    expect(doc.listeners.size).toBe(0);
    vi.advanceTimersByTime(MOVE_MS);
    expect(set).toHaveBeenCalledTimes(2);
  });

  it("never starts when the page is hidden", () => {
    const doc = fakeDoc(true);
    const set = vi.fn();
    startMoving(doc, set, MOVE_MS);
    vi.advanceTimersByTime(MOVE_MS);
    expect(set).not.toHaveBeenCalledWith(true);
    expect(set).toHaveBeenLastCalledWith(false);
    expect(doc.listeners.size).toBe(0);
  });

  it("the cleanup stops it, removes its listener and clears the timer", () => {
    const doc = fakeDoc();
    const set = vi.fn();
    const stop = startMoving(doc, set, MOVE_MS);
    stop();
    expect(set).toHaveBeenLastCalledWith(false);
    expect(doc.listeners.size).toBe(0);
    vi.advanceTimersByTime(MOVE_MS);
    expect(set).toHaveBeenCalledTimes(2);
  });
});

describe("the mute cookie", () => {
  it("round-trips muted and awake", () => {
    expect(readMuted(monkeyCookie(true))).toBe(true);
    expect(readMuted(monkeyCookie(false))).toBe(false);
    expect(readMuted(`muster_theme=dark; ${monkeyCookie(true)}`)).toBe(true);
  });

  it("counts a missing or unknown value as awake", () => {
    expect(isMuted(undefined)).toBe(false);
    expect(isMuted("")).toBe(false);
    expect(isMuted("zzz")).toBe(false);
    expect(readMuted("")).toBe(false);
    expect(readMuted("muster_monkey=zzz")).toBe(false);
  });

  it("is kept for the whole site", () => {
    expect(monkeyCookie(true)).toContain("path=/");
    expect(monkeyCookie(true)).toContain("max-age=34560000");
    expect(monkeyCookie(true)).toContain("samesite=lax");
  });
});

describe("the header button and the Settings switch", () => {
  it("reads Monkey helper when awake and Wake the monkey when muted", () => {
    const awake = renderToStaticMarkup(createElement(MonkeyProvider, { muted: false }, createElement(Monkey)));
    expect(awake).toContain('aria-label="Monkey helper"');
    expect(awake).toContain('aria-expanded="false"');
    expect(awake).not.toContain("Wake the monkey");

    const muted = renderToStaticMarkup(createElement(MonkeyProvider, { muted: true }, createElement(Monkey)));
    expect(muted).toContain('aria-label="Wake the monkey"');
    expect(muted).not.toContain("aria-expanded");
  });

  it("leaves the Settings checkbox unchecked when muted", () => {
    const switchFor = (muted: boolean) =>
      renderToStaticMarkup(createElement(MonkeyProvider, { muted }, createElement(MonkeySwitch)));
    expect(switchFor(false)).toMatch(/<input[^>]*checked=""/);
    expect(switchFor(true)).not.toMatch(/<input[^>]*checked=""/);
    expect(switchFor(true)).toContain("Monkey helper awake");
  });
});

describe("pickBubble", () => {
  const none = { muted: false, cheer: null, cheered: null, tip: null, seen: [] as string[] };
  const cheer = { id: 3, name: "Sprint 3" };

  it("shows an unseen tip for the page", () => {
    expect(pickBubble({ ...none, tip: "today" })).toEqual({ kind: "tip", key: "today" });
  });

  it("does not show a tip that was seen, nor one the app does not know", () => {
    expect(pickBubble({ ...none, tip: "today", seen: ["today"] })).toBeNull();
    expect(pickBubble({ ...none, tip: "nope" })).toBeNull();
    expect(pickBubble({ ...none })).toBeNull();
  });

  it("gives nothing while muted", () => {
    expect(pickBubble({ ...none, muted: true, tip: "today" })).toBeNull();
    expect(pickBubble({ ...none, muted: true, cheer })).toBeNull();
  });

  it("puts a cheer before a tip", () => {
    expect(pickBubble({ ...none, cheer, tip: "today" })).toEqual({ kind: "cheer", id: 3, name: "Sprint 3" });
  });

  it("does not cheer the same sprint twice, but does cheer a new one", () => {
    expect(pickBubble({ ...none, cheer, cheered: 3, tip: "today" })).toEqual({ kind: "tip", key: "today" });
    expect(pickBubble({ ...none, cheer: { id: 4, name: "Sprint 4" }, cheered: 3 })?.kind).toBe("cheer");
  });
});

describe("the tip and cheer cookies", () => {
  it("round-trips several tips and one cheered sprint", () => {
    const keys: TipKey[] = ["today", "team", "flow"];
    expect(readSeen(seenCookie(keys))).toEqual(keys);
    expect(readCheered(cheeredCookie(12))).toBe(12);
    expect(readSeen(`${monkeyCookie(true)}; ${seenCookie(["settings"])}`)).toEqual(["settings"]);
    expect(readMuted(`${monkeyCookie(true)}; ${seenCookie(["settings"])}`)).toBe(true);
  });

  it("reads a missing or junk value as empty", () => {
    expect(readSeen("")).toEqual([]);
    expect(readSeen("muster_monkey_seen=zzz.%%.constructor")).toEqual([]);
    expect(readCheered("")).toBe(null);
    expect(readCheered("muster_monkey_cheered=abc")).toBe(null);
  });

  it("keeps the same attributes as the mute cookie", () => {
    for (const c of [seenCookie(["team"]), cheeredCookie(1)]) {
      expect(c).toContain("path=/");
      expect(c).toContain("max-age=34560000");
      expect(c).toContain("samesite=lax");
    }
  });
});

describe("cheerFor", () => {
  const NOW = new Date("2026-01-25T00:00:00Z");
  const sprint = (id: number, completedAt: string | null, clean: boolean | null): Sprint => ({
    id,
    name: `Sprint ${id}`,
    state: "closed",
    startAt: null,
    endAt: null,
    completedAt,
    clean,
  });

  it("cheers the latest closed sprint when it was clean", () => {
    expect(cheerFor([sprint(1, "2026-01-10T00:00:00Z", true), sprint(2, "2026-01-20T00:00:00Z", true)], NOW)).toEqual({
      id: 2,
      name: "Sprint 2",
    });
  });

  it("does not fall back to an older clean sprint when the latest is not clean", () => {
    expect(
      cheerFor([sprint(1, "2026-01-10T00:00:00Z", true), sprint(2, "2026-01-20T00:00:00Z", false)], NOW),
    ).toBeNull();
    expect(cheerFor([sprint(1, "2026-01-20T00:00:00Z", null)], NOW)).toBeNull();
  });

  it("is silent for news older than 14 days, and keeps the cheer up to then", () => {
    expect(cheerFor([sprint(1, "2026-01-05T00:00:00Z", true)], NOW)).toBeNull();
    expect(cheerFor([sprint(1, "2026-01-11T00:00:00Z", true)], NOW)).toEqual({ id: 1, name: "Sprint 1" });
  });

  it("is null with no sprints", () => {
    expect(cheerFor([], NOW)).toBeNull();
  });
});

describe("the bubble and the tips", () => {
  const srcFiles = (dir: string): string[] =>
    readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
      e.isDirectory() ? srcFiles(join(dir, e.name)) : /\.tsx?$/.test(e.name) ? [join(dir, e.name)] : [],
    );
  const source = srcFiles(fileURLToPath(new URL("../src", import.meta.url)))
    .map((f) => readFileSync(f, "utf8"))
    .join("\n");

  it("has the text and the button, and never takes focus", () => {
    const html = renderToStaticMarkup(
      createElement(MonkeyBubble, { text: "Hello there", button: "Got it", onClose: () => {} }),
    );
    expect(html).toContain("Hello there");
    expect(html).toContain("<button");
    expect(html).toContain("Got it");
    expect(html).toContain('role="status"');
    expect(html).not.toContain("autofocus");
  });

  it("anchors every tip on a page, and keeps each under 90 characters", () => {
    for (const key of Object.keys(TIPS) as TipKey[]) {
      expect(source, key).toMatch(new RegExp(`tip=(\\{[^}]*)?"${key}"`));
      expect(TIPS[key].length, key).toBeLessThan(90);
    }
  });
});

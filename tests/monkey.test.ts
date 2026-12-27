import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Monkey, MonkeyArt, MonkeyProvider, MonkeySwitch } from "@/components/monkey";
import { PageHead } from "@/components/ui";
import { isMuted, MONKEY_SVG, MOVE_MS, type Mood, monkeyCookie, readMuted, startMoving } from "@/lib/monkey";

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
  const rules = [...gated.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((m) => ({ selector: m[1].trim(), body: m[2] }));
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
    expect(readMuted(monkeyCookie(true).split(";")[0])).toBe(true);
    expect(readMuted(monkeyCookie(false).split(";")[0])).toBe(false);
    expect(readMuted(`muster_theme=dark; ${monkeyCookie(true).split(";")[0]}`)).toBe(true);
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

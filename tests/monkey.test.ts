import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { HeadsUpBubble, MonkeyArt, MonkeyProvider, MonkeySwitch, ShlomiNotes } from "@/components/monkey";
import { PageHead } from "@/components/ui";
import type { HeadsUp } from "@/lib/headsup";
import {
  cheeredCookie,
  cheerFor,
  findTarget,
  isMuted,
  type Mood,
  monkeyCookie,
  type PageHit,
  POSES,
  panelMood,
  poseFor,
  readCheered,
  readMuted,
  tiltFor,
} from "@/lib/monkey";
import { SAMPLE_HREF } from "@/lib/sample-link";
import type { Sprint } from "@/lib/types";

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
const MOODS: Mood[] = ["idle", "alert", "point", "party", "sleep", "listening", "thinking", "talking"];

const srcFiles = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? srcFiles(join(dir, e.name)) : /\.tsx?$/.test(e.name) ? [join(dir, e.name)] : [],
  );
const sourceText = () =>
  srcFiles(fileURLToPath(new URL("../src", import.meta.url)))
    .map((f) => readFileSync(f, "utf8"))
    .join("\n");

describe("the top bar box, and no floating monkey", () => {
  it("leaves the header without a monkey", () => {
    const html = renderToStaticMarkup(createElement(PageHead, { title: "Team" }));
    expect(html).not.toContain('class="monkey ');
    expect(html).not.toContain("168px");
  });

  it("has no corner monkey in the layout, and main keeps only a small bottom gap", () => {
    const layout = read("../src/app/layout.tsx");
    // The floating <Monkey /> itself; <MonkeyProvider> stays, the top bar box and Settings need it.
    expect(layout).not.toMatch(/<Monkey[\s/>]/);
    expect(layout).not.toContain("pb-36");
    expect(layout).toMatch(/<main className="[^"]*\bpb-10\b[^"]*"/);
    expect(layout).not.toMatch(/fixed bottom-2/);
  });

  it("renders no mark and no card with nothing to say, awake or muted", () => {
    for (const muted of [false, true]) {
      const html = renderToStaticMarkup(
        createElement(MonkeyProvider, { muted }, createElement(ShlomiNotes, { box: { current: null } })),
      );
      expect(html).toBe('<div class="contents"></div>');
    }
  });

  it("lets the heads-up card catch the pointer, so it can be read and clicked", () => {
    const item: HeadsUp = {
      id: "sample-1",
      kind: "review",
      level: 1,
      text: "PR #3 waits for review",
      action: "Open the pull request",
      href: "https://github.com/acme/billing/pull/3",
      shownOn: [],
      stamp: "s1",
      ref: "#3",
    };
    const noop = () => {};
    const html = renderToStaticMarkup(
      createElement(HeadsUpBubble, { item, onOpen: noop, onSnooze: noop, onMute: noop }),
    );
    expect(html).toContain('role="status"');
    expect(html).toContain('data-note=""');
    expect(html).toContain("pointer-events-auto");
  });
});

describe("the pictures", () => {
  it("gives each mood its class, with moving only when asked", () => {
    for (const mood of MOODS) {
      expect(renderToStaticMarkup(createElement(MonkeyArt, { mood, moving: false }))).toContain(
        `class="monkey ${mood}"`,
      );
      expect(renderToStaticMarkup(createElement(MonkeyArt, { mood, moving: true }))).toContain(
        `class="monkey ${mood} moving"`,
      );
    }
  });

  it("shows one of the four pictures per mood, and mounts all four to preload them", () => {
    const expected: Record<Mood, string> = {
      idle: "happy",
      alert: "happy",
      point: "talking",
      party: "happy",
      sleep: "sleeping",
      listening: "happy",
      thinking: "thinking",
      talking: "talking",
    };
    for (const mood of MOODS) {
      const html = renderToStaticMarkup(createElement(MonkeyArt, { mood, moving: false }));
      for (const p of POSES) expect(html).toContain(`src="/shlomi/${p}.webp"`);
      expect(html.match(/data-on=/g)).toHaveLength(1);
      expect(html).toMatch(new RegExp(`src="/shlomi/${expected[mood]}\\.webp"[^>]*data-on="true"`));
    }
  });

  it("has each of the four pictures in public/shlomi", () => {
    for (const p of POSES) expect(existsSync(new URL(`../public/shlomi/${p}.webp`, import.meta.url))).toBe(true);
  });

  it("shows the '!' only when he is alert", () => {
    for (const mood of MOODS) {
      const html = renderToStaticMarkup(createElement(MonkeyArt, { mood, moving: true }));
      expect(html.includes("monkey-bang")).toBe(mood === "alert");
    }
  });

  it("draws no svg: he is pictures, a shadow and a pointer target", () => {
    const html = renderToStaticMarkup(createElement(MonkeyArt, { mood: "idle", moving: true }));
    expect(html).toContain("monkey-hit");
    expect(html).toContain("monkey-shadow");
    expect(html).not.toContain("<svg");
  });

  it("has no code-drawn monkey left in src", () => {
    expect(sourceText()).not.toContain("MONKEY_SVG");
  });
});

describe("the monkey CSS", () => {
  const css = read("../src/app/globals.css");
  const section = css.slice(css.indexOf("/* The monkey helper"));
  const mediaAt = section.indexOf("@media (prefers-reduced-motion: no-preference)");
  const keyframesAt = section.indexOf("@keyframes ");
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
    expect(animated.length).toBeGreaterThan(4);
  });

  it("needs the moving class for every animation rule", () => {
    for (const rule of animated) {
      for (const sel of rule.selector.split(",")) expect(sel.trim()).toMatch(/^\.monkey\.moving/);
    }
  });

  it("names its keyframes monkey-*, and every animation uses one of them", () => {
    const names = [...section.matchAll(/@keyframes (\S+)/g)].map((m) => m[1]);
    expect(names.length).toBeGreaterThan(0);
    for (const name of names) expect(name).toMatch(/^monkey-/);
    for (const rule of animated) {
      for (const m of rule.body.matchAll(/animation:\s*(monkey-\w+)/g)) expect(names).toContain(m[1]);
    }
  });

  it("lets a tap reach him on his middle and the '!' only", () => {
    expect(still).toMatch(/\.monkey-hit\s*\{[^}]*pointer-events:\s*none/);
    expect(section).toMatch(
      /\[data-shlomi\] \.monkey-hit,\s*\[data-shlomi\] \.monkey-bang\s*\{\s*pointer-events:\s*auto/,
    );
  });

  it("keeps the hand-by-ear lean static, outside the gate", () => {
    expect(still).toMatch(/\.monkey\.listening \.monkey-breath\s*\{\s*rotate:\s*6deg/);
  });
});

describe("nothing shows words before a click", () => {
  it("renders no card with a clean sprint cheer, and no card at all with nothing new", () => {
    const sprint: Sprint = {
      id: 3,
      name: "Sprint 3",
      state: "closed",
      startAt: null,
      endAt: null,
      completedAt: new Date().toISOString(),
      clean: true,
    };
    const cheer = cheerFor([sprint], new Date());
    expect(cheer).not.toBeNull();
    const html = renderToStaticMarkup(
      createElement(MonkeyProvider, { muted: false, cheer }, createElement(ShlomiNotes, { box: { current: null } })),
    );
    expect(html).not.toContain('role="status"');
    expect(html).not.toContain("closed with nothing left over");
    expect(html).not.toContain("Got it");
    expect(html).not.toContain("Nice");
  });

  it("keeps no tips in the source: no data-tip, no tip prop, no TIPS", () => {
    const source = sourceText();
    expect(source).not.toMatch(/\btip=/);
    expect(source).not.toMatch(/data-tip=/);
    expect(source).not.toMatch(/\bTIPS\b|pickBubble|MonkeyBubble/);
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

describe("the Settings switch", () => {
  it("leaves the Settings checkbox unchecked when muted", () => {
    const switchFor = (muted: boolean) =>
      renderToStaticMarkup(createElement(MonkeyProvider, { muted }, createElement(MonkeySwitch)));
    expect(switchFor(false)).toMatch(/<input[^>]*checked=""/);
    expect(switchFor(true)).not.toMatch(/<input[^>]*checked=""/);
    expect(switchFor(true)).toContain("Shlomi is awake");
  });
});

describe("the wordless cheer cookie", () => {
  it("round-trips one cheered sprint, and reads junk as none", () => {
    expect(readCheered(cheeredCookie(12))).toBe(12);
    expect(readCheered("")).toBe(null);
    expect(readCheered("muster_monkey_cheered=abc")).toBe(null);
  });

  it("keeps the same attributes as the mute cookie", () => {
    const c = cheeredCookie(1);
    expect(c).toContain("path=/");
    expect(c).toContain("max-age=34560000");
    expect(c).toContain("samesite=lax");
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

describe("the picture, the tilt and the Ask panel's mood", () => {
  it("picks the picture for every mood, with the beat only swapping talking and happy", () => {
    const cases: [Mood, string, string][] = [
      ["idle", "happy", "happy"],
      ["alert", "happy", "happy"],
      ["point", "talking", "happy"],
      ["party", "happy", "happy"],
      ["sleep", "sleeping", "sleeping"],
      ["listening", "happy", "happy"],
      ["thinking", "thinking", "thinking"],
      ["talking", "talking", "happy"],
    ];
    for (const [mood, still, beat] of cases) {
      expect(poseFor(mood, false)).toBe(still);
      expect(poseFor(mood, true)).toBe(beat);
    }
  });

  it("tilts toward the pointer, clamped, and not at all when centred", () => {
    expect(tiltFor(0, 0)).toEqual({ x: 0, y: 0 });
    expect(tiltFor(40, -80)).toEqual({ x: 2, y: 1 });
    expect(tiltFor(10000, 10000)).toEqual({ x: -8, y: 10 });
    expect(tiltFor(-10000, -10000)).toEqual({ x: 8, y: -10 });
  });

  it("gives the Ask panel's monkey its mood", () => {
    expect(panelMood({ muted: true, thinking: true, answered: true })).toBe("sleep");
    expect(panelMood({ muted: false, thinking: true, answered: true })).toBe("thinking");
    expect(panelMood({ muted: false, thinking: false, answered: true })).toBe("talking");
    expect(panelMood({ muted: false, thinking: false, answered: false })).toBe("idle");
  });
});

/** A fake page element: enough of the DOM for findTarget. */
type FakeNode = PageHit & { tag: string; href?: string; text: string; parent: FakeNode | null; shlomi: boolean };
function node(tag: string, o: { href?: string; text?: string; parent?: FakeNode; shlomi?: boolean } = {}): FakeNode {
  const self: FakeNode = {
    tag,
    href: o.href,
    text: o.text ?? "",
    parent: o.parent ?? null,
    shlomi: o.shlomi ?? false,
    getAttribute: (name: string) => (name === "href" ? (self.href ?? null) : null),
    get textContent() {
      return self.text;
    },
    closest(selector: string) {
      for (let n: FakeNode | null = self; n; n = n.parent) {
        const hit = selector === "[data-shlomi]" ? n.shlomi : selector.split(", ").includes(n.tag);
        if (hit) return n;
      }
      return null;
    },
    getBoundingClientRect: () => ({ top: 0, bottom: 0 }),
  };
  return self;
}
const page = (...all: FakeNode[]) => ({
  querySelectorAll: (selector: string) =>
    all.filter((n) =>
      selector === "a[href]" ? n.tag === "a" && n.href !== undefined : selector.split(", ").includes(n.tag),
    ),
});

describe("findTarget", () => {
  it("finds the link to the item's href", () => {
    const link = node("a", { href: "https://github.com/acme/billing/pull/3" });
    expect(findTarget(page(node("a", { href: "/x" }), link), { href: link.href ?? "", ref: "#3" })).toBe(link);
  });

  it("never matches the sample link, which every sample item shares", () => {
    const sample = node("a", { href: SAMPLE_HREF });
    expect(findTarget(page(sample), { href: SAMPLE_HREF, ref: "" })).toBeNull();
  });

  it("falls back to the row that names its ref, and returns the row, not the cell", () => {
    const row = node("tr", { text: "ORB-54 Fix the login" });
    const cell = node("td", { text: "ORB-54", parent: row });
    expect(findTarget(page(row, cell), { href: "", ref: "ORB-54" })).toBe(row);
  });

  it("never matches ORB-54 to ORB-540", () => {
    const longer = node("li", { text: "ORB-540 Something else" });
    expect(findTarget(page(longer), { href: "", ref: "ORB-54" })).toBeNull();
    const both = node("li", { text: "ORB-540" });
    const right = node("li", { text: "ORB-54 here" });
    expect(findTarget(page(both, right), { href: "", ref: "ORB-54" })).toBe(right);
  });

  it("does not match a ref when there is none, nor anything inside the monkey", () => {
    const row = node("li", { text: "ORB-1" });
    expect(findTarget(page(row), { href: "", ref: "" })).toBeNull();
    const own = node("a", { href: "https://x/1", shlomi: true });
    expect(findTarget(page(own), { href: "https://x/1", ref: "" })).toBeNull();
  });
});

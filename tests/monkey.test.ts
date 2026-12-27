import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { HeadsUpBubble, Monkey, MonkeyArt, MonkeyProvider, MonkeySwitch } from "@/components/monkey";
import { PageHead } from "@/components/ui";
import {
  ANTIC_MS,
  cheeredCookie,
  cheerFor,
  findTarget,
  flightFrames,
  isMuted,
  landingTop,
  MONKEY_SVG,
  type Mood,
  monkeyCookie,
  nextAntic,
  type PageHit,
  readCheered,
  readMuted,
} from "@/lib/monkey";
import type { HeadsUp } from "@/lib/headsup";
import { SAMPLE_HREF } from "@/lib/sample-link";
import type { Sprint } from "@/lib/types";

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
const MOODS: Mood[] = ["idle", "alert", "point", "party", "sleep", "listening"];

describe("the header and the one floating monkey", () => {
  it("leaves the header without a monkey", () => {
    const html = renderToStaticMarkup(createElement(PageHead, { title: "Team" }));
    expect(html).not.toContain('class="monkey ');
    expect(html).not.toContain("168px");
  });

  it("gives main room for the floating monkey, and puts the one monkey last in it", () => {
    const layout = read("../src/app/layout.tsx");
    expect(layout).not.toContain("168px");
    expect(layout).toMatch(/<main className="[^"]*\bpb-36\b[^"]*"/);
    expect(layout).toMatch(/\{children\}\s*<Monkey \/>\s*<\/main>/);
    expect(layout.match(/<Monkey \/>/g)).toHaveLength(1);
  });

  it("renders exactly one monkey, a 110px button, fixed at the bottom right on every size", () => {
    const html = renderToStaticMarkup(createElement(MonkeyProvider, { muted: false }, createElement(Monkey)));
    expect(html.match(/class="monkey /g)).toHaveLength(1);
    expect(html).toContain("w-[110px]");
    expect(html).toContain('class="pointer-events-none fixed bottom-2 right-[29px] z-20"');
    expect(html).toContain('class="pointer-events-none block h-[128px] w-[110px] rounded-full"');
    expect(html).not.toContain("lg:");
    expect(html).not.toContain("max-lg:");
    expect(read("../src/app/globals.css")).toContain(
      "[data-shlomi] .monkey svg * {\n  pointer-events: visiblePainted;",
    );
    expect(html).toContain('class="monkey-lean');
    expect(html).toContain('class="monkey-bob');
    // The wrapper carries the attribute the global width rule leaves out, so he keeps his own width.
    expect(html).toContain('data-shlomi=""');
    expect(read("../src/app/globals.css")).toContain("main > :not(header, dialog, [data-shlomi])");
    expect(html).not.toContain("w-auto");
  });

  it("lets the heads-up bubble catch the pointer, so it can be read and clicked", () => {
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
    expect(html).toContain("pointer-events-auto");
  });
});

describe("the drawing", () => {
  it("is the approved sketch's SVG, character for character", () => {
    const sketch = read("../docs/monkey-design.md").match(/const SVG = `([^`]*)`;/)?.[1];
    expect(sketch).toBeTruthy();
    expect(MONKEY_SVG).toBe(sketch);
  });

  it("gives each of the six moods its class, with moving only when asked", () => {
    for (const mood of MOODS) {
      expect(renderToStaticMarkup(createElement(MonkeyArt, { mood, moving: false }))).toContain(
        `class="monkey ${mood}"`,
      );
      expect(renderToStaticMarkup(createElement(MonkeyArt, { mood, moving: true }))).toContain(
        `class="monkey ${mood} moving"`,
      );
    }
  });

  it("adds an antic only while idle", () => {
    expect(renderToStaticMarkup(createElement(MonkeyArt, { mood: "idle", moving: true, antic: "scratch" }))).toContain(
      'class="monkey idle moving antic-scratch"',
    );
    expect(renderToStaticMarkup(createElement(MonkeyArt, { mood: "alert", moving: true, antic: "banana" }))).toContain(
      'class="monkey alert moving"',
    );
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
  const keyframesAt = section.indexOf("@keyframes monkey-bob");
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
      for (const sel of rule.selector.split(",")) expect(sel.trim()).toMatch(/^\.monkey(-bob)?\.moving/);
    }
  });

  it("has the bob, moving with him inside the gate", () => {
    expect(gated).toMatch(/\.monkey-bob\.moving\s*\{[^}]*animation:\s*monkey-bob\s+2\.8s/);
    expect(section).toMatch(/@keyframes monkey-bob\s*\{\s*50%\s*\{\s*transform:\s*translateY\(-9px\)/);
  });

  it("keeps the antics as poses, with the scratch animated inside the gate", () => {
    expect(still).toMatch(/\.monkey\.antic-banana \.banana\s*\{\s*display:\s*inline/);
    expect(still).toMatch(/\.monkey\.antic-banana \.armR\s*\{\s*transform:\s*rotate\(-100deg\)/);
    expect(gated).toContain(".monkey.moving.antic-scratch .armR");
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

describe("nothing shows words before a click", () => {
  it("renders no bubble with a clean sprint cheer, and no bubble at all with nothing new", () => {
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
    const html = renderToStaticMarkup(createElement(MonkeyProvider, { muted: false, cheer }, createElement(Monkey)));
    expect(html).not.toContain('role="status"');
    expect(html).not.toContain("closed with nothing left over");
    expect(html).not.toContain("Got it");
    expect(html).not.toContain("Nice");
  });

  it("keeps no tips in the source: no data-tip, no tip prop, no TIPS", () => {
    const srcFiles = (dir: string): string[] =>
      readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
        e.isDirectory() ? srcFiles(join(dir, e.name)) : /\.tsx?$/.test(e.name) ? [join(dir, e.name)] : [],
      );
    const source = srcFiles(fileURLToPath(new URL("../src", import.meta.url)))
      .map((f) => readFileSync(f, "utf8"))
      .join("\n");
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

describe("the header button and the Settings switch", () => {
  it("reads Shlomi when awake and Wake Shlomi when muted", () => {
    const awake = renderToStaticMarkup(createElement(MonkeyProvider, { muted: false }, createElement(Monkey)));
    expect(awake).toContain('aria-label="Shlomi"');
    expect(awake).toContain('aria-expanded="false"');
    expect(awake).not.toContain("Wake Shlomi");

    const muted = renderToStaticMarkup(createElement(MonkeyProvider, { muted: true }, createElement(Monkey)));
    expect(muted).toContain('aria-label="Wake Shlomi"');
    expect(muted).not.toContain("aria-expanded");
  });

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

describe("the flight", () => {
  it("ends at the target, squashes on landing, and arcs at most 24px to the left", () => {
    const frames = flightFrames(0, 200);
    expect(frames.at(-1)?.transform).toBe("translate(0px, 200px)");
    expect(frames.some((f) => f.transform.includes("scale(1.08, 0.9)"))).toBe(true);
    for (const f of frames) {
      const x = Number(/translate\((-?[\d.]+)px/.exec(f.transform)?.[1]);
      expect(x).toBeGreaterThanOrEqual(-24);
    }
  });

  it("keeps him inside the viewport, centred on the target when there is room", () => {
    expect(landingTop({ top: 100, bottom: 200 }, 800, 128)).toBe(86);
    expect(landingTop({ top: 0, bottom: 10 }, 800, 128)).toBe(8);
    expect(landingTop({ top: 790, bottom: 800 }, 800, 128)).toBe(664);
  });

  it("picks an antic of either kind, 20 to 45 seconds away", () => {
    const low = nextAntic(() => 0);
    const high = nextAntic(() => 0.999);
    expect(low).toEqual({ kind: "scratch", delayMs: 20000 });
    expect(high.kind).toBe("banana");
    expect(high.delayMs).toBeLessThanOrEqual(45000);
    expect(ANTIC_MS).toBe(3000);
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

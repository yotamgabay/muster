import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { avatarColor, filterItems, isPaletteKey, moveIndex, paletteItems, toneFor, voiceColors } from "@/lib/palette";

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");

const members = [
  { id: 1, name: "Dana Cohen", role: "Backend", active: true },
  { id: 2, name: "Omer Levi", role: "Frontend", active: false },
];
const meetings = [
  { id: 7, title: "Sprint 12 retro", day: "2026-12-20" },
  { id: 8, title: "Planning", day: "2026-12-21" },
];

describe("paletteItems", () => {
  it("lists the actions, every page, every member and every meeting, in that order", () => {
    const items = paletteItems(members, meetings, 0);
    const labels = items.map((i) => i.label);
    expect(labels.slice(0, 3)).toEqual(["Ask Shlomi", "Start standup", "New recording"]);
    for (const page of [
      "Today",
      "Presence",
      "Reviews",
      "Meetings",
      "Knowledge",
      "Team",
      "Manage team",
      "Delivery times",
      "Settings",
    ]) {
      expect(labels).toContain(page);
    }
    expect(items.find((i) => i.label === "Dana Cohen")).toMatchObject({ href: "/people/1", hint: "Backend" });
    expect(items.find((i) => i.label === "Omer Levi")?.hint).toBe("Frontend · inactive");
    expect(items.find((i) => i.label === "Planning")).toMatchObject({ href: "/meetings/8", hint: "2026-12-21" });
    const at = (label: string) => items.findIndex((i) => i.label === label);
    expect(at("Dana Cohen")).toBeLessThan(at("Planning"));
  });

  it("puts Ask Shlomi first, so Enter on an empty box opens it", () => {
    expect(paletteItems([], [], 0)[0]?.id).toBe("ask");
    expect(filterItems(paletteItems([], [], 0), "")[0]?.id).toBe("ask");
  });

  it("lists Reviews right after Presence, as the top bar does", () => {
    const labels = paletteItems(members, meetings, 0).map((i) => i.label);
    expect(labels.indexOf("Reviews")).toBe(labels.indexOf("Presence") + 1);
    expect(paletteItems([], [], 0).find((i) => i.label === "Reviews")?.href).toBe("/reviews");
  });

  it("links the new recording to the form and the standup to /standup", () => {
    const items = paletteItems([], [], 0);
    expect(items.find((i) => i.label === "New recording")?.href).toBe("/meetings?new=1");
    expect(items.find((i) => i.label === "Start standup")?.href).toBe("/standup");
  });

  it("offers the recording instead of a new one while a meeting is recorded", () => {
    const items = paletteItems([], [], 42);
    expect(items.find((i) => i.label === "Go to recording")?.href).toBe("/meetings/42");
    expect(items.some((i) => i.label === "New recording")).toBe(false);
  });

  it("sends a recording on the sample team to Settings, since it is in your own data", () => {
    const item = paletteItems([], [], 42, [], true).find((i) => i.label === "Go to recording");
    expect(item).toMatchObject({ href: "/settings", hint: "Switch to your own data to stop" });
  });

  it("does not ask to switch to stop on the sample team while the recording is saving", () => {
    const item = paletteItems([], [], 42, [], true, "saving").find((i) => i.label === "Go to recording");
    expect(item).toMatchObject({ href: "/settings", hint: "Saving" });
  });

  it.each([
    ["on", "Recording now"],
    ["saving", "Saving"],
    ["paused", "Paused"],
  ] as const)("on your own data, a %s recording reads %s", (status, hint) => {
    const item = paletteItems([], [], 42, [], false, status).find((i) => i.label === "Go to recording");
    expect(item).toMatchObject({ href: "/meetings/42", hint });
  });

  it("still offers the actions and pages with no members or meetings", () => {
    const items = paletteItems([], [], 0);
    expect(items.map((i) => i.label)).toContain("Start standup");
    expect(items.map((i) => i.label)).toContain("Today");
    expect(items.every((i) => i.href.length > 0)).toBe(true);
  });
});

describe("filterItems", () => {
  const items = paletteItems(members, meetings, 0);

  it("matches case-insensitively and needs every word", () => {
    expect(filterItems(items, "DANA").map((i) => i.label)).toEqual(["Dana Cohen"]);
    expect(filterItems(items, "sprint retro").map((i) => i.label)).toEqual(["Sprint 12 retro"]);
    expect(filterItems(items, "sprint zebra")).toEqual([]);
  });

  it("matches the hint too, and keeps the order", () => {
    expect(filterItems(items, "backend").map((i) => i.label)).toEqual(["Dana Cohen"]);
    const pages = filterItems(items, "e").map((i) => i.id);
    expect(pages.indexOf("page:/presence")).toBeLessThan(pages.indexOf("page:/reviews"));
  });

  it("puts a page's exact name first, not an action that shares its hint", () => {
    expect(filterItems(items, "sprint").some((i) => i.id.startsWith("page:"))).toBe(false);
    expect(filterItems(items, "meetings")[0]?.id).toBe("page:/meetings");
  });

  it("shows at most 50 items", () => {
    const many = Array.from({ length: 120 }, (_, i) => ({ id: 100 + i, title: `Meeting ${i}`, day: "2026-01-01" }));
    expect(filterItems(paletteItems([], many, 0), "meeting")).toHaveLength(50);
    expect(filterItems(paletteItems([], many, 0), "")).toHaveLength(50);
  });
});

describe("moveIndex", () => {
  it("moves with the arrows and wraps at both ends", () => {
    expect(moveIndex(0, "ArrowDown", 3)).toBe(1);
    expect(moveIndex(2, "ArrowDown", 3)).toBe(0);
    expect(moveIndex(0, "ArrowUp", 3)).toBe(2);
    expect(moveIndex(1, "ArrowUp", 3)).toBe(0);
  });
  it("jumps to the ends with Home and End, and ignores other keys", () => {
    expect(moveIndex(1, "Home", 3)).toBe(0);
    expect(moveIndex(0, "End", 3)).toBe(2);
    expect(moveIndex(1, "Enter", 3)).toBeNull();
    expect(moveIndex(0, "ArrowDown", 0)).toBeNull();
  });
});

describe("isPaletteKey", () => {
  const press = (over: Partial<{ key: string; ctrlKey: boolean; metaKey: boolean; altKey: boolean }>) => ({
    key: "k",
    ctrlKey: false,
    metaKey: false,
    altKey: false,
    ...over,
  });
  it("is true for Ctrl+K and Cmd+K", () => {
    expect(isPaletteKey(press({ ctrlKey: true }))).toBe(true);
    expect(isPaletteKey(press({ metaKey: true }))).toBe(true);
  });
  it("is false for a plain k, and for Alt", () => {
    expect(isPaletteKey(press({}))).toBe(false);
    expect(isPaletteKey(press({ altKey: true }))).toBe(false);
    expect(isPaletteKey(press({ ctrlKey: true, altKey: true }))).toBe(false);
  });
  it("is true for the K key on a Hebrew layout, by its physical code", () => {
    expect(isPaletteKey({ key: "ל", code: "KeyK", ctrlKey: true, metaKey: false, altKey: false })).toBe(true);
  });
  it("is false for a Latin letter on the K key (Dvorak keeps its own shortcuts)", () => {
    expect(isPaletteKey({ key: "t", code: "KeyK", ctrlKey: true, metaKey: false, altKey: false })).toBe(false);
  });
});

describe("avatarColor", () => {
  it("gives the same colour for the same name, from a fixed set", () => {
    expect(avatarColor("Dana Cohen")).toBe(avatarColor("Dana Cohen"));
    const seen = new Set(["Dana", "Omer", "Noa", "Yael", "Ben", "Tal", "Gil", "Maya"].map(avatarColor));
    for (const c of seen) expect(c).toMatch(/^#[0-9a-f]{6}$/);
    expect(seen.size).toBeGreaterThan(1);
  });
});

describe("toneFor", () => {
  const team = ["Ana", "Ben", "Cai", "Dor", "Eli", "Fay"];
  it("gives the first six team members six different colours", () => {
    const colours = team.map((n) => toneFor(n, team));
    expect(new Set(colours).size).toBe(6);
  });
  it("gives a seventh or unknown name its avatarColor", () => {
    expect(toneFor("Gil", [...team, "Gil"])).toBe(avatarColor("Gil"));
    expect(toneFor("Nobody", team)).toBe(avatarColor("Nobody"));
    expect(toneFor("Dana", [])).toBe(avatarColor("Dana"));
  });
});

describe("voiceColors", () => {
  const team = ["Ana", "Ben", "Cai", "Dor", "Eli", "Fay"];
  it("gives all different colours for up to 12 voices", () => {
    const names = Array.from({ length: 12 }, (_, i) => `Voice ${i}`);
    const colours = voiceColors(names, team);
    expect(colours).toHaveLength(12);
    expect(new Set(colours).size).toBe(12);
  });
  it("gives different colours to two names whose avatarColor is equal", () => {
    const [a, b] = findSameAvatar();
    expect(avatarColor(a)).toBe(avatarColor(b));
    const colours = voiceColors([a, b], []);
    expect(colours[0]).not.toBe(colours[1]);
  });
  it("gives a first-six team member their toneFor colour, in the order of the names", () => {
    const names = ["Fay", "Someone", "Ana"];
    const colours = voiceColors(names, team);
    expect(colours[0]).toBe(toneFor("Fay", team));
    expect(colours[2]).toBe(toneFor("Ana", team));
    expect(new Set(colours).size).toBe(3);
  });
  it("repeats colours only past twelve voices", () => {
    const names = Array.from({ length: 13 }, (_, i) => `Voice ${i}`);
    expect(voiceColors(names, []).length).toBe(13);
  });
});

describe("tickets in the palette", () => {
  const site = "https://acme.atlassian.net/browse";
  const tickets = [
    {
      key: "ORB-52",
      title: "Invoice export",
      owner: "Dana Cohen",
      status: "In Progress",
      url: `${site}/ORB-52`,
      done: false,
    },
    { key: "ORB-520", title: "Login page", owner: "Noa Brown", status: "To Do", url: `${site}/ORB-520`, done: false },
    {
      key: "ORB-7",
      title: "Retro follow-up",
      owner: "Unassigned",
      status: "In Review",
      url: `${site}/ORB-7`,
      done: false,
    },
  ];
  const items = paletteItems(members, meetings, 0, tickets);
  const ids = (list: { id: string }[]) => list.map((i) => i.id);
  const finished = {
    key: "ORB-527",
    title: "Retire old export",
    owner: "Noa Brown",
    status: "Done",
    url: `${site}/ORB-527`,
    done: true,
  };

  it("lists a finished ticket for its full key in any case, padded or not, first and as external", () => {
    for (const query of ["orb-527", " ORB-527 "]) {
      const [first] = filterItems(paletteItems([], [], 0, [finished]), query);
      expect(first).toMatchObject({
        id: "ticket:ORB-527",
        external: true,
        hint: "Noa Brown · Done",
        href: `${site}/ORB-527`,
      });
    }
  });

  it("does not list a finished ticket for an empty query, a partial key, a word of its title, or its status", () => {
    const all = paletteItems([], [], 0, [finished]);
    for (const query of ["", "ORB-52", "orb", "Retire", "done"]) {
      expect(ids(filterItems(all, query))).not.toContain("ticket:ORB-527");
    }
    expect(ids(filterItems(items, "orb-527"))).toEqual([]);
  });

  it("still finds unfinished tickets by part of the key and by title", () => {
    expect(ids(filterItems(items, "orb-5"))).toContain("ticket:ORB-52");
    expect(ids(filterItems(items, "Invoice"))).toEqual(["ticket:ORB-52"]);
  });

  it("finds a ticket by its full key in any case, by part of the key, and by words from its title", () => {
    expect(ids(filterItems(items, "orb-7"))).toContain("ticket:ORB-7");
    expect(ids(filterItems(items, "ORB-5"))).toContain("ticket:ORB-52");
    expect(ids(filterItems(items, "invoice"))).toEqual(["ticket:ORB-52"]);
  });

  it("gives a ticket the hint owner · status, and does not list it for the owner or the status alone", () => {
    const ticket = items.find((i) => i.id === "ticket:ORB-52");
    expect(ticket?.label).toBe("ORB-52 Invoice export");
    expect(ticket?.hint).toBe("Dana Cohen · In Progress");
    expect(ids(filterItems(items, "Noa"))).not.toContain("ticket:ORB-520");
    expect(ids(filterItems(items, "progress"))).not.toContain("ticket:ORB-52");
  });

  it("puts an exact key first, even against a meeting that contains it and a longer key", () => {
    const busy = [{ id: 9, title: "Chase ORB-52 today", day: "2026-12-20" }];
    const many = Array.from({ length: 60 }, (_, i) => ({
      id: 200 + i,
      title: `ORB-52 chat ${i}`,
      day: "2026-01-01",
    }));
    const list = filterItems(paletteItems(members, [...busy, ...many], 0, tickets), "ORB-52");
    expect(list[0]?.id).toBe("ticket:ORB-52");
    expect(list).toHaveLength(50);
    expect(ids(filterItems(items, "orb-520"))[0]).toBe("ticket:ORB-520");
  });

  it("lists no tickets for an empty query and keeps the order of the other items", () => {
    const withTickets = filterItems(items, "   ");
    expect(withTickets.some((i) => i.ticket !== undefined)).toBe(false);
    expect(ids(withTickets)).toEqual(ids(filterItems(paletteItems(members, meetings, 0), "")));
  });

  it("marks a ticket as external, with its Jira URL as href", () => {
    const ticket = items.find((i) => i.id === "ticket:ORB-7");
    expect(ticket).toMatchObject({
      external: true,
      href: "https://acme.atlassian.net/browse/ORB-7",
      ticket: "ORB-7",
    });
    expect(items.some((i) => i.id === "page:/planner")).toBe(false);
  });

  it("opens a chosen ticket in a new tab and not in the app", () => {
    const source = read("../src/components/palette.tsx");
    expect(source).toContain('window.open(it.href, "_blank", "noopener,noreferrer")');
  });

  it("opens a sample ticket's dialog instead of a new tab", () => {
    const source = read("../src/components/palette.tsx");
    expect(source).toContain("window.dispatchEvent(new Event(SAMPLE_EVENT));");
    expect(source.indexOf("it.href === SAMPLE_HREF")).toBeLessThan(source.indexOf("window.open(it.href"));
    const sample = paletteItems([], [], 0, [{ ...tickets[0]!, url: "#sample-data" }]).find(
      (i) => i.id === "ticket:ORB-52",
    );
    expect(sample?.href).toBe("#sample-data");
  });
});

/** Two names that share an avatarColor, found by search so the test does not depend on the hash. */
function findSameAvatar(): [string, string] {
  const seen = new Map<string, string>();
  for (let i = 0; ; i++) {
    const name = `Person ${i}`;
    const c = avatarColor(name);
    const prev = seen.get(c);
    if (prev) return [prev, name];
    seen.set(c, name);
  }
}

describe("palette source", () => {
  it("offers Ask Shlomi when nothing matches, and sends the typed text along as the event detail", () => {
    const src = read("../src/components/palette.tsx");
    expect(src).toContain('{ id: "ask-typed", label: "Ask Shlomi"');
    expect(src).toContain('shown.length === 0 && query.trim() !== "" ? [asked] : shown');
    expect(src).toContain("new CustomEvent(ASK_EVENT, { detail })");
    expect(src).toContain('const detail = it.id === "ask-typed" ? query : ""');
    expect(src).not.toContain("Nothing found");
  });

  it("keeps the Ask Shlomi box's face, always awake, and the Ctrl K hint and palette title", () => {
    const src = read("../src/components/palette.tsx");
    expect(src).toContain('src="/shlomi/happy.webp"');
    expect(src).not.toContain("sleeping");
    expect(src).toContain("<kbd");
    expect(src).toContain("Ctrl K");
    expect(src).toContain('title="Ask Shlomi"');
    expect(src).toContain('placeholder="Search or ask"');
  });
});

describe("design tokens and DESIGN.md", () => {
  it("DESIGN.md names the approved colours", () => {
    const design = read("../DESIGN.md");
    for (const hex of ["#f6f5f9", "#e7e4ef", "#5b3cc4", "#b4500f", "#24124f", "#ff8a3d"]) {
      expect(design).toContain(hex);
    }
  });

  it("globals.css holds the light values, each with a dark pair", () => {
    const css = read("../src/app/globals.css");
    const pairs: [string, string, string][] = [
      ["ground", "#f6f5f9", "#120d1f"],
      ["panel", "#ffffff", "#1b1530"],
      ["sunk", "#f0eff4", "#251e3d"],
      ["line", "#e7e4ef", "#332b4f"],
      ["ink", "#17131f", "#eeebf6"],
      ["dim", "#6b647d", "#a59dbd"],
      ["brand", "#5b3cc4", "#a48cf5"],
      ["on-brand", "#ffffff", "#1a0f3a"],
      ["accent", "#b4500f", "#ff9d5c"],
      ["review", "#24124f", "#d9d0f5"],
      ["side", "#24124f", "#1c0e3e"],
      ["side-raised", "#382566", "#2e1d5c"],
      ["shadow", "rgb(36 18 79 / 0.06)", "rgb(0 0 0 / 0.4)"],
      ["shadow-deep", "rgb(36 18 79 / 0.45)", "rgb(0 0 0 / 0.7)"],
    ];
    for (const [name, light, dark] of pairs) {
      expect(css).toContain(`--c-${name}: light-dark(${light}, ${dark});`);
    }
    expect(css).toContain("--c-side-ink: #ffffff;");
    expect(css).toContain("--c-side-dim: #bfb3dd;");
    expect(css).toContain("--c-spark: #ff8a3d;");
    expect(css).toContain("--color-spark: var(--c-spark);");
    expect(css).toContain("--shadow-card: 0 1px 2px var(--c-shadow), 0 8px 24px -18px var(--c-shadow-deep);");
    expect(css).toContain("font-size: 13.5px;");
    expect(css).toContain("font-variant-numeric: tabular-nums;");
  });
});

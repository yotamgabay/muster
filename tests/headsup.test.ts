import { mkdtempSync, rmSync, utimesSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { HeadsUpBubble } from "@/components/monkey";
import {
  EMPTY_MEMORY,
  type HeadsUp,
  MEMORY_KEEP,
  type Memory,
  note,
  openItems,
  pickHeadsUp,
  readMemory,
  snooze,
} from "@/lib/headsup";
import { candidates, type HeadsUpSources } from "@/lib/headsup-rules";
import type { OpenPoint } from "@/lib/meetings/store";
import type { Issue, Member, PullRequest, Snapshot } from "@/lib/types";

/** January 2026: the 5th is a Monday, the 12th the next one. */
const at = (d: number, h = 0) => new Date(2026, 0, d, h).toISOString();
const day = (d: number) => `2026-01-${String(d).padStart(2, "0")}`;
const member = (id: number, name: string): Member => ({
  id,
  name,
  role: "",
  groupName: "",
  focus: 100,
  jiraAccountId: `j${id}`,
  githubLogin: `g${id}`,
  active: true,
});
const pull = (over: Partial<PullRequest> = {}): PullRequest => ({
  id: "acme/billing#3",
  repo: "acme/billing",
  number: 3,
  title: "Secret pricing change",
  author: "G1",
  createdAt: at(5),
  firstReviewAt: null,
  mergedAt: null,
  closedAt: null,
  additions: 1,
  deletions: 1,
  draft: false,
  issueKey: null,
  url: "https://github.com/acme/billing/pull/3",
  ...over,
});
const issue = (key: string, over: Partial<Issue> = {}): Issue => ({
  key,
  summary: "Thing",
  type: "Story",
  status: "In Progress",
  statusCategory: "doing",
  assigneeId: "j1",
  points: 1,
  createdAt: at(1),
  resolvedAt: null,
  sprintId: null,
  url: `https://acme.atlassian.net/browse/${key}`,
  ...over,
});
const base = (over: Partial<Snapshot> = {}): Snapshot => ({
  members: [member(1, "Ana Lee")],
  holidays: [],
  issues: [],
  transitions: [],
  pulls: [],
  sprints: [],
  presence: [],
  settings: {
    workWeek: [1, 2, 3, 4, 5],
    devStatuses: ["In Progress"],
    reviewStatuses: ["In Review"],
    doneStatuses: ["Done"],
    blockedStatuses: ["Blocked"],
    historyDays: 90,
    jiraSite: "acme.atlassian.net",
    jiraEmail: "",
    jiraProjects: ["ORB"],
    jiraBoardId: null,
    githubHost: "github.com",
    githubAuth: "cli",
    githubRepos: ["acme/billing"],
    hebrewHolidays: false,
    llmUrl: "",
    summaryModel: "",
    wordsModel: "fast",
    googleClientId: "",
    llmModel: "",
    taskHow: "",
    taskTitle: "{title}",
    taskBody: "",
    taskProject: "",
    taskType: "Task",
    taskLang: "meeting",
  },
  ...over,
});
const none: HeadsUpSources = { recordings: [], todos: [] };
const todo = (over: Partial<OpenPoint> = {}): OpenPoint => ({
  id: 1,
  meetingId: 4,
  kind: "todo",
  text: "Write the rollout note",
  voiceId: null,
  memberId: null,
  owner: "",
  line: null,
  auto: false,
  done: false,
  title: "Retro of the sprint",
  day: day(5),
  meetingKind: "retro",
  who: "Ana Lee",
  ...over,
});
const item = (id: string, over: Partial<HeadsUp> = {}): HeadsUp => ({
  id,
  kind: "unowned",
  level: 1,
  text: "Something to look at.",
  action: "Open meeting",
  href: "/meetings/1",
  shownOn: [],
  stamp: "1",
  ref: "",
  ...over,
});
const D1 = day(5);

describe("thresholds of the rules", () => {
  const reviews = (now: string) =>
    candidates(base({ pulls: [pull({ createdAt: at(5) })] }), none, new Date(now), "live:").filter(
      (x) => x.kind === "review",
    );

  it("review: one working day fires, less than that does not, three working days is level 2", () => {
    expect(reviews(at(5, 12))).toEqual([]);
    const one = reviews(at(6));
    expect(one).toHaveLength(1);
    expect(one[0]).toMatchObject({ id: "live:review:acme/billing#3", level: 1, shownOn: ["/"] });
    expect(one[0]?.text).toBe("Pull request billing#3 has waited 1 day for a review.");
    expect(one[0]).toMatchObject({ stamp: at(5), ref: "#3" });
    expect(reviews(at(8))[0]?.level).toBe(2);
  });

  // Blocked since Monday 00:00 and no update: two working days pass by Wednesday.
  const stuck = (over: Partial<Issue> = {}) =>
    base({
      issues: [issue("ORB-1", { status: "Blocked", ...over })],
      transitions: [
        { issueKey: "ORB-1", at: at(2), from: "To Do", to: "In Progress" },
        { issueKey: "ORB-1", at: at(5), from: "In Progress", to: "Blocked" },
      ],
    });
  const blocked = (now: string, over: Partial<Issue> = {}) =>
    candidates(stuck(over), none, new Date(now), "live:").filter((x) => x.kind === "blocked");

  it("blocked: two working days fire, less than two do not, five working days is level 2", () => {
    expect(blocked(at(6, 12))).toEqual([]);
    const two = blocked(at(7));
    expect(two).toHaveLength(1);
    expect(two[0]).toMatchObject({
      id: "live:blocked:ORB-1",
      level: 1,
      href: "https://acme.atlassian.net/browse/ORB-1",
      ref: "ORB-1",
      stamp: at(5),
    });
    expect(two[0]?.text).toBe("ORB-1 is blocked, with no update for 2 days.");
    expect(two[0]?.shownOn).toEqual(["/", "/standup", "/team", "/people/1"]);
    expect(blocked(at(12))[0]?.level).toBe(2);
  });

  it("a ticket updated yesterday is not reported however long it is blocked", () => {
    expect(blocked(at(7, 12), { updatedAt: at(6, 9) })).toEqual([]);
    expect(blocked(at(30), { updatedAt: at(28, 9) })).toEqual([]);
  });

  it("retro: fires on the team working day just before planning, and on no other day", () => {
    const sprints = base({
      sprints: [{ id: 2, name: "Sprint 2", state: "future", startAt: at(12), endAt: at(19) }],
      pulls: [],
    });
    const retro = (now: string) =>
      candidates(sprints, { recordings: [], todos: [todo()] }, new Date(now), "live:").filter(
        (x) => x.kind === "retro",
      );
    expect(retro(at(8, 10))).toEqual([]);
    const [r] = retro(at(9, 10));
    expect(r).toMatchObject({
      id: "live:retro:2026-01-12",
      level: 2,
      action: "Open retro",
      href: "/meetings/4",
      stamp: "4:1",
      ref: "",
    });
    expect(r?.text).toMatch(/^The retro of 5 Jan has had 1 task open for \d+ days?\.$/);
    expect(r?.shownOn).toEqual(["/meetings", "/meetings/4"]);
  });

  it("unowned: a meeting of the last two weeks with a task nobody owns is level 1, older ones are not counted", () => {
    const meetings = (t: OpenPoint[], now: string) =>
      candidates(base(), { recordings: [], todos: t }, new Date(now), "live:").filter((x) => x.kind === "unowned");
    const [u] = meetings([todo({ who: "", meetingKind: "other", meetingId: 7, day: D1 })], at(12));
    expect(u).toMatchObject({
      id: "live:unowned:7",
      level: 1,
      href: "/meetings/7",
      shownOn: ["/meetings", "/meetings/7"],
    });
    expect(u?.text).toMatch(/^The meeting of 5 Jan has had 1 task nobody owns for \d+ days?\.$/);
    expect(u).toMatchObject({ stamp: "1", ref: "" });
    expect(meetings([todo({ who: "", meetingKind: "other", day: "2025-12-01" })], at(12))).toEqual([]);
    expect(meetings([todo({ who: "Ana Lee", meetingKind: "other" })], at(12))).toEqual([]);
  });

  it("failed: a failed transcript and an unfinished recording are level 2, a recording that is still sounding is not", () => {
    const failed = (recordings: HeadsUpSources["recordings"]) =>
      candidates(base(), { recordings, todos: [] }, new Date(at(12)), "live:");
    expect(failed([{ meetingId: 3, day: D1, state: "failed", sounding: false }])[0]).toMatchObject({
      id: "live:failed:3",
      level: 2,
      href: "/meetings/3",
      shownOn: ["/meetings/3"],
      stamp: "failed",
      ref: "",
    });
    expect(failed([{ meetingId: 3, day: D1, state: "failed", sounding: false }])[0]?.text).toMatch(
      /^The transcript of the 5 Jan meeting failed \d+ days? ago\.$/,
    );
    expect(failed([{ meetingId: 3, day: D1, state: "recording", sounding: false }])[0]?.text).toMatch(
      /^The recording of 5 Jan has been unfinished for \d+ days?\.$/,
    );
    expect(failed([{ meetingId: 3, day: D1, state: "recording", sounding: true }])).toEqual([]);
    expect(failed([{ meetingId: 3, day: "2025-12-01", state: "failed", sounding: false }])).toEqual([]);
  });

  it("puts the most urgent first, and never names a person or a pull request title", () => {
    const s = base({ issues: stuck().issues, transitions: stuck().transitions, pulls: [pull()] });
    const items = candidates(
      s,
      { recordings: [{ meetingId: 3, day: D1, state: "failed", sounding: false }], todos: [todo({ who: "" })] },
      new Date(at(12)),
      "live:",
    );
    expect(items.map((x) => x.kind)).toEqual(["failed", "blocked", "review", "unowned"]);
    const text = items.map((x) => x.text).join(" ");
    expect(text).not.toMatch(/Ana|Lee|Secret|pricing|Retro of|Write the/);
  });
});

describe("the one shown", () => {
  const d1 = day(12);
  const d2 = day(13);

  it("never picks a review or blocked item on the Today page, and never one on a page it is shown on", () => {
    const review = item("live:review:x", { kind: "review", shownOn: ["/"] });
    const blocked = item("live:blocked:ORB-1", { kind: "blocked", shownOn: ["/", "/standup"] });
    const retro = item("live:retro:2026-01-12", { kind: "retro", level: 2, shownOn: ["/meetings"] });
    expect(pickHeadsUp([review, blocked], EMPTY_MEMORY, d1, "/")).toBeNull();
    expect(pickHeadsUp([retro], EMPTY_MEMORY, d1, "/meetings")).toBeNull();
    expect(pickHeadsUp([retro], EMPTY_MEMORY, d1, "/team")).toEqual(retro);
  });

  it("shows one new item a day: a second unseen one waits for tomorrow", () => {
    const a = item("live:unowned:1");
    const b = item("live:unowned:2");
    const mem = note(EMPTY_MEMORY, a, d1);
    expect(pickHeadsUp([b], mem, d1, "/team")).toBeNull();
    expect(pickHeadsUp([b], mem, d2, "/team")).toEqual(b);
    expect(pickHeadsUp([a], mem, d1, "/team")).toEqual(a);
  });

  it("shows a worse level again the same day", () => {
    const low = item("live:blocked:ORB-1", { kind: "blocked", level: 1 });
    const high = { ...low, level: 2 as const };
    const mem = note(EMPTY_MEMORY, low, d1);
    expect(pickHeadsUp([high], mem, d1, "/team")).toEqual(high);
    expect(note(mem, high, d2).newDay).toBe(d2);
    expect(note(mem, high, d2).seen[high.id]).toBe(2);
  });

  it("Snooze hides an item on any day and at any level, until its stamp changes", () => {
    const a = item("live:failed:3", { kind: "failed", level: 1, stamp: "failed" });
    const mem = snooze(note(EMPTY_MEMORY, a, d1), a);
    const again = readMemory(JSON.stringify(mem));
    expect(pickHeadsUp([a], again, d1, "/team")).toBeNull();
    expect(pickHeadsUp([a], again, d2, "/team")).toBeNull();
    expect(pickHeadsUp([{ ...a, level: 2 }], again, d2, "/team")).toBeNull();
    expect(pickHeadsUp([{ ...a, stamp: "recording" }], again, d2, "/team")).toEqual({ ...a, stamp: "recording" });
  });

  it("Snooze keeps the item out of a tour, and a tour holds at most three of the open ones", () => {
    const items = [1, 2, 3, 4, 5].map((n) => item(`live:unowned:${n}`));
    const dismissed = readMemory(JSON.stringify({ dismissed: ["live:unowned:1"] }));
    const mem = snooze(dismissed, items[1] as HeadsUp);
    expect(openItems(items, mem).map((x) => x.id)).toEqual(["live:unowned:3", "live:unowned:4", "live:unowned:5"]);
    expect(openItems(items, EMPTY_MEMORY)).toHaveLength(5);
  });

  it("keeps the newest 200 of each part of the memory", () => {
    let mem: Memory = EMPTY_MEMORY;
    for (let i = 0; i < MEMORY_KEEP + 5; i++) {
      const it = item(`live:unowned:${i}`);
      mem = snooze(note(mem, it, d1), it);
    }
    expect(Object.keys(mem.seen)).toHaveLength(MEMORY_KEEP);
    expect(Object.keys(mem.snoozed)).toHaveLength(MEMORY_KEEP);
    expect(Object.keys(mem.snoozed).at(-1)).toBe(`live:unowned:${MEMORY_KEEP + 4}`);
    const old = readMemory(JSON.stringify({ dismissed: Array.from({ length: MEMORY_KEEP + 5 }, (_, i) => `d${i}`) }));
    expect(old.dismissed).toHaveLength(MEMORY_KEEP);
    expect(old.dismissed.at(-1)).toBe(`d${MEMORY_KEEP + 4}`);
  });

  it("reads junk as an empty memory, and keeps only the parts that are sound", () => {
    expect(readMemory(null)).toEqual(EMPTY_MEMORY);
    expect(readMemory("not json {")).toEqual(EMPTY_MEMORY);
    expect(readMemory("[]")).toEqual(EMPTY_MEMORY);
    const part = readMemory('{"seen":{"a":5,"b":2},"later":{"c":"2026-01-05"},"dismissed":[1,"d"],"current":3}');
    expect(part).toMatchObject({ seen: { b: 2 }, snoozed: {}, dismissed: ["d"], current: "" });
    expect(readMemory('{"snoozed":{"x":"1","y":3}}').snoozed).toEqual({ x: "1" });
  });

  it("dismissed from an older version stays hidden, whatever its stamp", () => {
    const a = item("live:failed:3", { kind: "failed", level: 1 });
    const mem = readMemory(JSON.stringify({ dismissed: [a.id] }));
    expect(pickHeadsUp([{ ...a, level: 2 }], mem, d2, "/team")).toBeNull();
    expect(pickHeadsUp([{ ...a, stamp: "other" }], mem, d2, "/team")).toBeNull();
  });
});

describe("the rules' texts", () => {
  it("every text holds a duration, and each item has its action, href, stamp and ref, never a name", () => {
    const s = base({ issues: [], transitions: [], pulls: [pull()] });
    const items = candidates(
      s,
      {
        recordings: [
          { meetingId: 3, day: D1, state: "failed", sounding: false },
          { meetingId: 5, day: D1, state: "recording", sounding: false },
        ],
        todos: [todo({ who: "" }), todo({ who: "", meetingId: 8, id: 2 })],
      },
      new Date(at(12)),
      "live:",
    );
    expect(items.map((x) => x.kind).sort()).toEqual(["failed", "failed", "review", "unowned", "unowned"]);
    for (const x of items) {
      expect(x.text, x.id).toMatch(/\b(days?|less than a day)\b/);
      expect(x.text, x.id).not.toMatch(/Ana|Lee|Secret|pricing/);
      expect(x.action, x.id).not.toBe("");
      expect(x.href, x.id).not.toBe("");
      expect(x.stamp, x.id).not.toBe("");
    }
  });
});

describe("HeadsUpBubble", () => {
  const noop = () => {};

  it("shows the text, one button-styled link, Snooze and Mute, and no Later or Dismiss", () => {
    const html = renderToStaticMarkup(
      createElement(HeadsUpBubble, {
        item: item("live:review:x", {
          kind: "review",
          text: "Pull request billing#3 has waited 2 days for a review.",
          action: "Open pull request",
          href: "https://github.com/acme/billing/pull/3",
        }),
        onOpen: noop,
        onSnooze: noop,
        onMute: noop,
      }),
    );
    expect(html).toContain("Pull request billing#3 has waited 2 days for a review.");
    expect(html.match(/<a /g)).toHaveLength(1);
    expect(html).toContain('target="_blank"');
    expect(html).toContain(">Open pull request</a>");
    expect(html).toContain(">Snooze</button>");
    expect(html).toContain(">Mute</button>");
    expect(html).not.toContain("Later");
    expect(html).not.toContain("Dismiss");
    expect(html).not.toContain(">Next<");
    expect(html).toContain("w-64");
    expect(html).toContain("break-words");
    expect(html).toContain("max-h-[60vh]");
    expect(html).toContain("bg-panel");
  });

  it("uses an ordinary link for a page in Muster", () => {
    const html = renderToStaticMarkup(
      createElement(HeadsUpBubble, {
        item: item("live:unowned:7", { href: "/meetings/7", action: "Open meeting" }),
        onOpen: noop,
        onSnooze: noop,
        onMute: noop,
      }),
    );
    expect(html).toContain('href="/meetings/7"');
    expect(html).not.toContain("_blank");
  });

  it("shows Next, or Done on the last item of a tour", () => {
    const next = renderToStaticMarkup(
      createElement(HeadsUpBubble, {
        item: item("live:unowned:7"),
        next: { label: "Next", onClick: noop },
        onOpen: noop,
        onSnooze: noop,
        onMute: noop,
      }),
    );
    expect(next).toContain(">Next</button>");
    const done = renderToStaticMarkup(
      createElement(HeadsUpBubble, {
        item: item("live:unowned:7"),
        next: { label: "Done", onClick: noop },
        onOpen: noop,
        onSnooze: noop,
        onMute: noop,
      }),
    );
    expect(done).toContain(">Done</button>");
  });
});

describe("recordingNow", () => {
  const dir = mkdtempSync(join(tmpdir(), "muster-headsup-"));
  let db: typeof import("@/lib/db");
  let store: typeof import("@/lib/meetings/store");
  let rec: typeof import("@/lib/meetings/recording");

  beforeAll(async () => {
    process.env.MUSTER_DATA_DIR = dir;
    db = await import("@/lib/db");
    store = await import("@/lib/meetings/store");
    rec = await import("@/lib/meetings/recording");
    db.setMode("live");
  });
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  it("is true while sound came in lately, and false once it stopped or the recording is finished", () => {
    const id = store.addRecording({ title: "Sync", day: "2026-03-02", kind: "other" }, 2);
    expect(rec.recordingNow()).toBe(false);
    expect(rec.writeSound(id, 0, new Uint8Array(320).fill(1))).toBe(true);
    expect(rec.recordingNow()).toBe(true);

    const quiet = new Date(Date.now() - 20 * 60_000);
    utimesSync(rec.soundFile(id), quiet, quiet);
    expect(rec.recordingNow()).toBe(false);

    rec.writeSound(id, 0, new Uint8Array(320).fill(1));
    expect(rec.recordingNow()).toBe(true);
    store.setRecording("live", id, { state: "done" });
    expect(rec.recordingNow()).toBe(false);
  });
});

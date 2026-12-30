import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { lanes, markers } from "@/app/meetings/[id]/lanes";
import { onMoment, selectMoment } from "@/app/meetings/[id]/moment";
import { type Ask, jumpTo, Timeline, type TimelineLane, WhoIs } from "@/app/meetings/[id]/timeline";
import { ShellProvider } from "@/components/shell-context";
import { StringsProvider } from "@/components/strings";
import { likeliest } from "@/lib/meetings/prints";
import type { MeetingLine, MeetingPoint, Topic, Transcript } from "@/lib/types";

// Off, React works as usual. On, a component can be called by hand: state lives in slots and a transition runs at once.
const hooks = vi.hoisted(() => ({ on: false, slots: [] as unknown[], cursor: 0 }));
vi.mock("react", async (original) => {
  const react = await original<typeof import("react")>();
  const { en } = await import("@/strings/en");
  // The real hooks are kept under other names, so each draw picks one set by hooks.on, whole, and never calls a hook by name in a branch.
  const realContext = react.useContext;
  const realState = react.useState;
  const realTransition = react.useTransition;
  const fakeState = (init: unknown) => {
    const i = hooks.cursor++;
    if (!(i in hooks.slots)) hooks.slots[i] = init;
    const set = (v: unknown) => {
      hooks.slots[i] = v;
    };
    return [hooks.slots[i], set];
  };
  return {
    ...react,
    useContext: (c: Parameters<typeof react.useContext>[0]) => (hooks.on ? en : realContext(c)),
    useState: (init: unknown) => (hooks.on ? fakeState(init) : realState(init)),
    useTransition: () => (hooks.on ? [false, (run: () => unknown) => void run()] : realTransition()),
  };
});
vi.mock("@/app/meetings/actions", () => ({ setVoice: vi.fn(async () => ({ ok: true, message: "" })) }));

const dir = mkdtempSync(join(tmpdir(), "muster-timeline-"));
let db: typeof import("@/lib/db");
let store: typeof import("@/lib/meetings/store");

beforeAll(async () => {
  process.env.MUSTER_DATA_DIR = dir;
  db = await import("@/lib/db");
  store = await import("@/lib/meetings/store");
  db.setMode("live");
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));
afterEach(() => store.forgetVoices());

const lines: MeetingLine[] = [
  { n: 1, voiceId: 1, at: 0, text: "Ship it" },
  { n: 2, voiceId: 2, at: 30, text: "Agreed" },
  { n: 3, voiceId: 3, at: 90, text: "Who tests it?" },
];
const names = new Map([
  [1, "Dana Cohen"],
  [2, "Speaker 4"],
  [3, "Dana Cohen"],
]);
const point = (id: number, kind: MeetingPoint["kind"], line: number | null): MeetingPoint => ({
  id,
  meetingId: 1,
  kind,
  text: `point ${id}`,
  voiceId: null,
  memberId: null,
  owner: "",
  line,
  auto: false,
  done: false,
});
const timeline = lanes(lines, names, 120, new Set([3]));
const laneRows: TimelineLane[] = timeline.lanes.map((l) => ({
  ...l,
  label: l.voices[0] === 2 ? "Speaker 4" : "Speaker 1",
  unknown: l.voices[0] === 2,
}));
const topics: Topic[] = [
  { startSec: 5, title: "What broke" },
  { startSec: 60, title: "What next" },
];
const ask: Ask = {
  voiceId: 2,
  label: "Speaker 4",
  guesses: [
    { memberId: 5, guestId: null, name: "Noor" },
    { memberId: null, guestId: 7, name: "Gil" },
  ],
  remembered: true,
};

function render(props: Partial<Parameters<typeof Timeline>[0]> = {}, lang: "en" | "he" = "en") {
  const all = {
    lanes: laneRows,
    end: timeline.end,
    marks: markers(
      [point(1, "todo", 1), point(2, "decision", 2), point(3, "question", 3), point(4, "change", 1)],
      lines,
    ),
    topics,
    sound: true,
    from: "live" as const,
    ask,
    ...props,
  };
  return renderToStaticMarkup(
    createElement(
      ShellProvider,
      { demo: false, team: [] },
      createElement(StringsProvider, { lang }, createElement(Timeline, all)),
    ),
  );
}

describe("the timeline panel", () => {
  it("shows the topics in order, with the one holding the position highlighted", () => {
    const html = render();
    expect(html.indexOf('title="What broke"')).toBeGreaterThan(-1);
    expect(html.indexOf('title="What broke"')).toBeLessThan(html.indexOf('title="What next"'));
    expect(html).toMatch(/title="What broke" aria-current="true" class="[^"]*bg-sel/);
    expect(html).toMatch(/title="What next" class="[^"]*bg-chap/);
    // The first topic starts at 0, so the two share the whole meeting.
    expect(html).toContain("flex:60 1 0");
    expect(render({ topics: [] })).not.toContain("<fieldset");
  });

  it("shows one lane per name, suggested ones apart, with initials, name, minutes and two waveform paths", () => {
    const rows = render().split('class="flex h-[34px] items-center"').slice(1);
    expect(rows).toHaveLength(3);
    expect(rows[0]).toContain(">DC</span>");
    expect(rows[0]).toContain(">Dana Cohen</bdi>");
    expect(rows[0]).toContain("<bdi>8s</bdi>");
    expect(rows[0]).not.toContain("not checked");
    expect(rows[1]).toContain(">?</span>");
    expect(rows[1]).toContain(">Voice 4</bdi>");
    expect(rows[2]).toContain("not checked");
    for (const row of rows) expect(row.split("</button>")[1]?.split("<path").length).toBe(3);
  });

  it("colours every lane, named or not, with its own solid colour", () => {
    const rows = render().split('class="flex h-[34px] items-center"').slice(1);
    const colour = (row: string) => row.match(/background-color:(#[0-9a-f]{6})/)?.[1];
    for (const row of rows) expect(colour(row)).toBeDefined();
    expect(colour(rows[0]!)).not.toBe(colour(rows[1]!));
    expect(rows[1]).not.toContain("var(--mut)");
    expect(rows[1]).not.toContain("border-dashed");
    expect(rows[0]).toContain("text-[9px]");
  });

  it("shows an icon for each task, decision and question, and none for a change or a point with no line", () => {
    const html = render();
    expect(html).toContain('aria-label="Task: point 1"');
    expect(html).toContain('aria-label="Decision: point 2"');
    expect(html).toContain('aria-label="Open question: point 3"');
    expect(html).not.toContain("point 4");
    expect(render({ marks: markers([point(9, "todo", null)], lines) })).not.toContain("point 9");
  });

  it("sets marks that are close together side by side", () => {
    const html = render({ marks: markers([point(1, "todo", 1), point(2, "todo", 1)], lines) });
    expect(html).toContain("left:calc(0% + -24px)");
    expect(html).toContain("left:calc(0% + 0px)");
  });

  it("has no play or speed without sound, and keeps the rest", () => {
    const html = render({ sound: false });
    expect(html).not.toContain('aria-label="Play"');
    expect(html).not.toContain('aria-label="Speed');
    for (const word of ["What broke", "Dana Cohen", "Task: point 1", "Previous moment", "Next moment"])
      expect(html).toContain(word);
    expect(render()).toContain('aria-label="Play"');
    expect(render()).toContain('aria-label="Speed 1×"');
  });

  it("places each mark at its own time, even when it shares a group with an earlier one", () => {
    // 10 s and 11 s in a 120 s meeting: close enough to share a group, but not the same spot.
    const html = render({
      marks: [
        { id: 1, kind: "todo", text: "a", at: 10 },
        { id: 2, kind: "todo", text: "b", at: 11 },
      ],
    });
    expect(html).toMatch(/calc\(8\.33\d*% \+ -24px\)/);
    expect(html).toMatch(/calc\(9\.16\d*% \+ 0px\)/);
  });

  it("disables Previous and Next only when there is no moment to go to", () => {
    // The default marks are at 0, 30 and 90 s: at 0 s nothing is before, and 30 s is after.
    const html = render();
    expect(html).toMatch(/<button type="button" disabled="" class="[^"]*"><bdi>Previous moment<\/bdi>/);
    expect(html).toMatch(/<button type="button" class="[^"]*"><bdi>Next moment<\/bdi>/);
    const none = render({ marks: [] });
    expect(none).toMatch(/disabled="" class="[^"]*"><bdi>Next moment<\/bdi>/);
  });

  it("lets a long lane name wrap onto two lines, but cuts a suggested lane's name so 'not checked' keeps its place", () => {
    expect(render()).toContain("line-clamp-2 text-[14px] leading-4");
    expect(render()).toContain("truncate text-[14px] leading-4");
    expect(render()).toContain('<span class="whitespace-nowrap text-[13px] leading-4 text-dim">not checked</span>');
  });

  it("gives lane names and topics their hover colours, and buttons the design's weight", () => {
    expect(render()).toContain("hover:bg-sel/55");
    expect(render()).toContain("hover:text-ink");
    expect(render()).toContain("font-medium whitespace-nowrap");
  });

  it("asks who an unknown voice is, with a button for each guess", () => {
    const html = render();
    expect(html).toContain("Who is Voice 4?");
    expect(html).toContain("<bdi>Noor</bdi></button>");
    expect(html).toContain("<bdi>Gil</bdi></button>");
    expect(render({ ask: null })).not.toContain("Who is");
    expect(render({ ask: { ...ask, guesses: [] } })).not.toContain("Who is");
  });

  it("is in Hebrew for a Hebrew UI, and still runs left to right", () => {
    const html = render({}, "he");
    expect(html.startsWith('<div dir="ltr" lang="he"')).toBe(true);
    expect(html).toContain('<span dir="rtl"');
    for (const word of ["ניגון", "הרגע הקודם", "הרגע הבא", "מי זה קול 4?", "לא נבדק", "משימה: point 1", "8 שנ׳"])
      expect(html).toContain(word);
    for (const word of ["Previous moment", "Who is", "not checked"]) expect(html).not.toContain(word);
  });
});

describe("jumping to a moment from the marks", () => {
  it("moves to the moment and plays from there when there is sound", () => {
    const calls: string[] = [];
    jumpTo(
      (t) => calls.push(`seek ${t}`),
      30,
      () => calls.push("play"),
    );
    expect(calls).toEqual(["seek 30", "play"]);
  });

  it("only moves the time without sound", () => {
    const calls: string[] = [];
    jumpTo((t) => calls.push(`seek ${t}`), 90, null);
    expect(calls).toEqual(["seek 90"]);
  });
});

describe("naming a voice from the panel", () => {
  type Props = Record<string, unknown> & { children?: unknown };
  const elements = (node: unknown): ReactElement<Props>[] => {
    if (Array.isArray(node)) return node.flatMap(elements);
    if (typeof node !== "object" || node === null || !("props" in node)) return [];
    const el = node as ReactElement<Props>;
    return [el, ...elements(el.props.children)];
  };
  /** Lanes as the page draws them again once the voice has its name. */
  const renamed = laneRows.map((l) => (l.voices[0] === 2 ? { ...l, name: "Noor", unknown: false } : l));
  /** Draws WhoIs by hand, as voice-pick-refused.test.ts does with VoiceName: there is no DOM here. */
  const draw = (a: Ask | null, rows = laneRows) => {
    hooks.on = true;
    hooks.cursor = 0;
    const out = elements(WhoIs({ ask: a, lanes: rows, from: "live" }));
    hooks.on = false;
    return out;
  };
  const press = async (a: Ask) => {
    hooks.slots = [];
    const button = draw(a).find((el) => el.type === "button")!;
    (button.props.onClick as () => void)();
    await new Promise((done) => setTimeout(done, 0));
  };
  const status = (out: ReactElement<Props>[]) => {
    const el = out.find((x) => x.props.role === "status");
    return el ? renderToStaticMarkup(el) : "";
  };

  it("saves with one press, then says the name and that the voice will be known", async () => {
    const { setVoice } = await import("@/app/meetings/actions");
    await press(ask);
    expect(setVoice).toHaveBeenLastCalledWith(2, 5, "", "live", null);
    const said = status(draw(null, renamed));
    expect(said).toContain("Voice 4 is Noor.");
    expect(said).toContain("Troop will know this voice next time.");
  });

  it("does not promise to know a voice that was not kept", async () => {
    await press({ ...ask, remembered: false });
    const said = status(draw(null, renamed));
    expect(said).toContain("Voice 4 is Noor.");
    expect(said).not.toContain("next time");
  });

  it("shows the server's message when the save is refused, and keeps the buttons", async () => {
    const { setVoice } = await import("@/app/meetings/actions");
    vi.mocked(setVoice).mockResolvedValueOnce({ ok: false, message: "That person is no longer on the team." });
    await press(ask);
    const out = draw(ask);
    expect(out.find((el) => el.props.role === "alert")?.props.children).toBe("That person is no longer on the team.");
    expect(out.filter((el) => el.type === "button")).toHaveLength(2);
    expect(status(out)).toBe("");
  });
});

/** One voice per print, each with one line. */
function talk(prints: ({ print: number[]; seconds: number } | null)[]): Transcript {
  return {
    voices: prints.map((_, i) => `Speaker ${i + 1}`),
    lines: prints.map((_, i) => ({ voice: i, at: i * 5, text: `Line from ${i + 1}` })),
    seconds: 30,
    prints,
  };
}
function meeting(t: Transcript): number {
  const id = store.addRecording({ title: "Retro", day: "2026-01-05", kind: "retro" }, 2);
  store.saveTranscript("live", id, t);
  return id;
}
const person = (name: string) =>
  db.saveMember({ name, role: "", focus: 100, jiraAccountId: null, githubLogin: null, active: true, groupName: "" });

describe("guessing who a voice is", () => {
  it("ranks people by likeness, however unlike, and leaves out short speech and other lengths", () => {
    const known = [
      { memberId: 1, print: [1, 0, 0], seconds: 30 },
      { memberId: 2, print: [0, 1, 0], seconds: 30 },
      { memberId: 3, print: [0, 0, 1], seconds: 5 },
      { memberId: 4, print: [1, 0], seconds: 30 },
    ];
    expect(likeliest({ print: [0.2, 1, 0], seconds: 20 }, known, 3)).toEqual([2, 1]);
    expect(likeliest({ print: [0.2, 1, 0], seconds: 20 }, known, 1)).toEqual([2]);
    expect(likeliest({ print: [1, 0, 0], seconds: 5 }, known, 3)).toEqual([]);
    expect(likeliest(null, known, 3)).toEqual([]);
  });

  it("offers the likeliest person first, then free members by name, and says whether the voice is kept", () => {
    const ids = [person("Zed"), person("Avi"), person("Bar"), person("Cal")];
    const member = (id: number) => db.listMembers().find((m) => m.id === id)!;
    const first = meeting(talk([{ print: [1, 0, 0], seconds: 20 }]));
    store.nameVoice(store.listVoices(first)[0]!.id, { member: member(ids[0]!) });

    const second = meeting(talk([{ print: [0.5, 1, 0], seconds: 20 }, null]));
    const [unknown, silent] = store.listVoices(second);
    const guesses = store.guessPeople(unknown!.id);
    expect(guesses).toHaveLength(3);
    expect(guesses[0]).toEqual({ memberId: ids[0], guestId: null, name: "Zed" });
    expect(guesses.slice(1).map((g) => g.name)).toEqual(["Avi", "Bar"]);
    expect(store.voiceRemembered(unknown!.id)).toBe(true);
    expect(store.voiceRemembered(silent!.id)).toBe(false);

    // A member already on a voice of this meeting is not offered to fill the list.
    store.nameVoice(silent!.id, { member: member(ids[1]!) });
    expect(store.guessPeople(unknown!.id).map((g) => g.name)).toEqual(["Zed", "Bar", "Cal"]);

    store.deleteMeeting(first);
    store.deleteMeeting(second);
    for (const id of ids) db.deleteMember(id);
  });
});

it("tells everyone listening which moment was picked, until they stop", () => {
  vi.stubGlobal("window", new EventTarget());
  const moment = { id: 4, line: 2, at: 30, play: true };
  const heard: unknown[] = [];
  const stop = onMoment((m) => heard.push(m));
  selectMoment(moment);
  stop();
  selectMoment(moment);
  expect(heard).toEqual([moment]);
  vi.unstubAllGlobals();
});

it("the lane name keeps its alignment class apart from its picked colour", () => {
  const source = readFileSync(new URL("../src/app/meetings/[id]/timeline.tsx", import.meta.url), "utf8");
  expect(source).toContain("text-start ${picked");
});

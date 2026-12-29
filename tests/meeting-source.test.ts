import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createElement, isValidElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Row } from "@/app/meetings/points";
import { ShellProvider } from "@/components/shell-context";

const dir = mkdtempSync(join(tmpdir(), "muster-meeting-source-"));
let db: typeof import("@/lib/db");
let store: typeof import("@/lib/meetings/store");
let Tabs: typeof import("@/components/tabs").Tabs;
let Points: typeof import("@/app/meetings/points").Points;
let AddPoint: typeof import("@/app/meetings/points").AddPoint;
let recording: typeof import("@/lib/meetings/recording");
let Sound: typeof import("@/app/meetings/[id]/sound").Sound;
let RecordingPanel: typeof import("@/app/meetings/[id]/recording").RecordingPanel;
let FixLines: typeof import("@/app/meetings/[id]/fix").FixLines;
let Find: typeof import("@/app/meetings/[id]/find").Find;
let Timeline: typeof import("@/app/meetings/[id]/timeline").Timeline;
let StringsProvider: typeof import("@/components/strings").StringsProvider;

beforeAll(async () => {
  process.env.MUSTER_DATA_DIR = dir;
  db = await import("@/lib/db");
  store = await import("@/lib/meetings/store");
  recording = await import("@/lib/meetings/recording");
  ({ Tabs } = await import("@/components/tabs"));
  ({ Points, AddPoint } = await import("@/app/meetings/points"));
  ({ Sound } = await import("@/app/meetings/[id]/sound"));
  ({ RecordingPanel } = await import("@/app/meetings/[id]/recording"));
  ({ FixLines } = await import("@/app/meetings/[id]/fix"));
  ({ Find } = await import("@/app/meetings/[id]/find"));
  ({ Timeline } = await import("@/app/meetings/[id]/timeline"));
  ({ StringsProvider } = await import("@/components/strings"));
  db.setMode("live");
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const about = { title: "Retro", day: "2026-01-05", kind: "retro" as const };

function elements(node: unknown): ReactElement<Record<string, unknown>>[] {
  if (Array.isArray(node)) return node.flatMap((n) => elements(n));
  if (!isValidElement<Record<string, unknown>>(node)) return [];
  return [node, ...elements(node.props.children)];
}

/** The first element, anywhere in the tree or its props, that matches. Actions such as Copy keep theirs in props. */
function found(
  node: unknown,
  match: (el: ReactElement<Record<string, unknown>>) => boolean,
): ReactElement<Record<string, unknown>> | undefined {
  if (Array.isArray(node)) return node.map((n) => found(n, match)).find(Boolean);
  if (isValidElement<Record<string, unknown>>(node)) return match(node) ? node : found(node.props, match);
  if (typeof node !== "object" || node === null) return undefined;
  return Object.values(node)
    .map((v) => found(v, match))
    .find(Boolean);
}

/** Whether the element, or one anywhere in its props, is of this type. Tabs and the header menu keep their content in props. */
function holds(node: unknown, type: unknown): boolean {
  if (Array.isArray(node)) return node.some((n) => holds(n, type));
  if (isValidElement<Record<string, unknown>>(node)) return node.type === type || holds(node.props, type);
  return typeof node === "object" && node !== null && Object.values(node).some((v) => holds(v, type));
}

/** The rows of the Action items section, which is in the Summary tab: the lead's, then unassigned, then others'. */
function actionRows(tabs: { id: string; content: unknown }[], title = "Action items"): Row[] {
  const summary = elements(tabs.find((t) => t.id === "summary")!.content);
  const section = summary.find((el) => el.props.title === title)!;
  return elements(section.props.children)
    .filter((el) => el.type === Points)
    .flatMap((el) => el.props.rows as Row[]);
}

describe("naming while the transcript is written again", () => {
  it("offers no voice names on the page while it is written, and offers them once that has failed", async () => {
    const id = store.addRecording(about, 2);
    store.saveTranscript("live", id, {
      voices: ["Speaker 1", "Speaker 2"],
      lines: [
        { voice: 0, at: 0, text: "Ship the build on Friday." },
        { voice: 1, at: 5, text: "Agreed." },
      ],
      seconds: 10,
    });
    const { Voices } = await import("@/app/meetings/[id]/voices");
    const { default: MeetingPage } = await import("@/app/meetings/[id]/page");
    store.setRecording("live", id, { state: "working" });
    expect(holds(await MeetingPage({ params: Promise.resolve({ id: String(id) }) }), Voices)).toBe(false);
    store.setRecording("live", id, { state: "failed" });
    expect(holds(await MeetingPage({ params: Promise.resolve({ id: String(id) }) }), Voices)).toBe(true);
    store.deleteMeeting(id);
  });
  it("offers no old voice for a task while it is written, but every active member", async () => {
    const id = store.addRecording(about, 2);
    store.saveTranscript("live", id, {
      voices: ["Speaker 1", "Speaker 2"],
      lines: [
        { voice: 0, at: 0, text: "Ship the build on Friday." },
        { voice: 1, at: 5, text: "Agreed." },
      ],
      seconds: 10,
    });
    const noor = db.saveMember({
      name: "Noor",
      role: "",
      groupName: "",
      focus: 100,
      jiraAccountId: null,
      githubLogin: null,
      active: true,
    });
    store.nameVoice(store.listVoices(id)[0]!.id, { member: db.listMembers().find((m) => m.id === noor)! });
    store.setRecording("live", id, { state: "working" });

    const { default: MeetingPage } = await import("@/app/meetings/[id]/page");
    const page = await MeetingPage({ params: Promise.resolve({ id: String(id) }) });
    const tabs = elements(page).find((el) => el.type === Tabs)!.props.tabs as {
      id: string;
      content: unknown;
    }[];
    const add = elements(tabs.find((t) => t.id === "summary")!.content).find(
      (el) => el.type === AddPoint && el.props.kind === "todo",
    )!;
    const values = (add.props.choices as { value: string }[]).map((c) => c.value);
    expect(values.filter((v) => v.startsWith("v"))).toEqual([]);
    expect(values).toEqual(
      db
        .listMembers()
        .filter((m) => m.active)
        .map((m) => `m${m.id}`),
    );

    store.deleteMeeting(id);
    db.deleteMember(noor);
  });
});

describe("a transcript kept when transcribing again stopped", () => {
  it("keeps the sound and says the old transcript was kept", async () => {
    const id = store.addRecording(about, 2);
    store.saveTranscript("live", id, {
      voices: ["Speaker 1"],
      lines: [{ voice: 0, at: 0, text: "Ship the build on Friday." }],
      seconds: 10,
    });
    recording.writeSound(id, 0, new Uint8Array(32000), "live");
    store.setRecording("live", id, { state: "failed", message: "Stopped." });

    const { default: MeetingPage } = await import("@/app/meetings/[id]/page");
    const page = await MeetingPage({ params: Promise.resolve({ id: String(id) }) });
    expect(holds(page, Sound)).toBe(true);
    const html = renderToStaticMarkup(elements(page).find((el) => el.type === RecordingPanel)!);
    expect(html).toContain("The old transcript was kept");
    expect(html).toContain("Stopped.");
    expect(html).not.toContain("No transcript yet");

    recording.deleteSound(id);
    expect(holds(await MeetingPage({ params: Promise.resolve({ id: String(id) }) }), RecordingPanel)).toBe(false);
    store.deleteMeeting(id);
  });

  it("still says there is no transcript when a failed recording has no lines", async () => {
    const id = store.addRecording(about, 2);
    recording.writeSound(id, 0, new Uint8Array(32000), "live");
    store.setRecording("live", id, { state: "failed", message: "Stopped." });

    const { default: MeetingPage } = await import("@/app/meetings/[id]/page");
    const page = await MeetingPage({ params: Promise.resolve({ id: String(id) }) });
    const html = renderToStaticMarkup(elements(page).find((el) => el.type === RecordingPanel)!);
    expect(html).toContain("No transcript yet");

    recording.deleteSound(id);
    store.deleteMeeting(id);
  });
});

describe("namesakes offered as task owners", () => {
  const about2 = { title: "Planning", day: "2026-01-06", kind: "planning" as const };
  const member = (name: string) =>
    db.saveMember({ name, role: "", groupName: "", focus: 100, jiraAccountId: null, githubLogin: null, active: true });
  const meeting = () =>
    store.addMeeting(about2, {
      voices: ["Speaker 1", "Speaker 2"],
      lines: [
        { voice: 0, at: 0, text: "Ship the build on Friday." },
        { voice: 1, at: 5, text: "Agreed." },
      ],
      seconds: 10,
    });
  const choicesOf = async (id: number) => {
    const { default: MeetingPage } = await import("@/app/meetings/[id]/page");
    const page = await MeetingPage({ params: Promise.resolve({ id: String(id) }) });
    const tabs = elements(page).find((el) => el.type === Tabs)!.props.tabs as {
      id: string;
      content: unknown;
    }[];
    const add = elements(tabs.find((t) => t.id === "summary")!.content).find(
      (el) => el.type === AddPoint && el.props.kind === "todo",
    )!;
    return add.props.choices as { value: string; name: string }[];
  };
  const offered = async (id: number) => (await choicesOf(id)).map((c) => c.value);

  it("offers a namesake that no voice stands for, next to the voice linked to the other", async () => {
    const dana1 = member("Dana");
    const dana2 = member("Dana");
    const id = meeting();
    const [voice1, voice2] = store.listVoices(id);
    store.nameVoice(voice1!.id, { member: db.listMembers().find((m) => m.id === dana1)! });

    expect(await offered(id)).toEqual([`v${voice1!.id}`, `v${voice2!.id}`, `m${dana2}`]);

    store.deleteMeeting(id);
    db.deleteMember(dana1);
    db.deleteMember(dana2);
  });

  it("offers both namesakes when a voice is linked to each", async () => {
    const dana1 = member("Dana");
    const dana2 = member("Dana");
    const id = meeting();
    const [voice1, voice2] = store.listVoices(id);
    store.nameVoice(voice1!.id, { member: db.listMembers().find((m) => m.id === dana1)! });
    store.nameVoice(voice2!.id, { member: db.listMembers().find((m) => m.id === dana2)! });

    expect(await offered(id)).toEqual([`v${voice1!.id}`, `v${voice2!.id}`]);

    store.deleteMeeting(id);
    db.deleteMember(dana1);
    db.deleteMember(dana2);
  });

  it("offers both namesakes while a voice has only the typed name Dana", async () => {
    const dana1 = member("Dana");
    const dana2 = member("Dana");
    const id = meeting();
    const [voice1, voice2] = store.listVoices(id);
    store.nameVoice(voice1!.id, { name: "Dana" });

    // A typed name stands for no member, so it hides neither of the namesakes.
    expect(await offered(id)).toEqual([`v${voice1!.id}`, `v${voice2!.id}`, `m${dana1}`, `m${dana2}`]);

    store.deleteMeeting(id);
    db.deleteMember(dana1);
    db.deleteMember(dana2);
  });

  it("offers a suggested name marked as not checked, and still offers its member", async () => {
    const dana = member("Dana");
    const id = meeting();
    const [voice1, voice2] = store.listVoices(id);
    store.nameVoice(voice1!.id, { member: db.listMembers().find((m) => m.id === dana)! });
    db.db().prepare("UPDATE voice SET suggested=1 WHERE id=?").run(voice1!.id);

    expect(await offered(id)).toEqual([`v${voice1!.id}`, `v${voice2!.id}`, `m${dana}`]);
    expect((await choicesOf(id))[0]).toEqual({ value: `v${voice1!.id}`, name: "Dana, not checked" });

    store.deleteMeeting(id);
    db.deleteMember(dana);
  });
});

describe("a task given to a suggested name", () => {
  it("shows the name as not checked in the task row and in the copied document", async () => {
    const dana = db.saveMember({
      name: "Dana",
      role: "",
      groupName: "",
      focus: 100,
      jiraAccountId: null,
      githubLogin: null,
      active: true,
    });
    const id = store.addMeeting(
      { title: "Planning", day: "2026-01-06", kind: "planning" as const },
      { voices: ["Speaker 1"], lines: [{ voice: 0, at: 0, text: "Write the docs." }], seconds: 10 },
    );
    const [voice1] = store.listVoices(id);
    store.nameVoice(voice1!.id, { member: db.listMembers().find((m) => m.id === dana)! });
    store.addPoint(id, "todo", "Write docs", voice1!.id);
    db.db().prepare("UPDATE voice SET suggested=1 WHERE id=?").run(voice1!.id);

    const { default: MeetingPage } = await import("@/app/meetings/[id]/page");
    const page = await MeetingPage({ params: Promise.resolve({ id: String(id) }) });
    const tabs = elements(page).find((el) => el.type === Tabs)!.props.tabs as {
      id: string;
      content: unknown;
    }[];
    const rows = actionRows(tabs);
    expect(rows.map((r) => r.who)).toEqual(["Dana, not checked"]);
    const copy = found(page, (el) => el.props.markdown !== undefined)!;
    expect(String(copy.props.markdown)).toContain("Dana, not checked");

    store.deleteMeeting(id);
    db.deleteMember(dana);
  });

  it("shows the name as not checked in the document's language, in a Hebrew meeting", async () => {
    const dana = db.saveMember({
      name: "Dana",
      role: "",
      groupName: "",
      focus: 100,
      jiraAccountId: null,
      githubLogin: null,
      active: true,
    });
    const id = store.addMeeting(
      { title: "תכנון", day: "2026-01-06", kind: "planning" as const },
      { voices: ["Speaker 1"], lines: [{ voice: 0, at: 0, text: "Write the docs." }], seconds: 10 },
    );
    const [voice1] = store.listVoices(id);
    store.nameVoice(voice1!.id, { member: db.listMembers().find((m) => m.id === dana)! });
    store.addPoint(id, "todo", "לכתוב את המסמכים", voice1!.id);
    db.db().prepare("UPDATE voice SET suggested=1 WHERE id=?").run(voice1!.id);

    const { default: MeetingPage } = await import("@/app/meetings/[id]/page");
    const page = await MeetingPage({ params: Promise.resolve({ id: String(id) }) });
    const tabs = elements(page).find((el) => el.type === Tabs)!.props.tabs as {
      id: string;
      content: unknown;
    }[];
    // The section's heading is in the meeting's language too.
    expect(actionRows(tabs, "משימות").map((r) => r.who)).toEqual(["Dana, לא נבדק"]);
    const article = found(page, (el) => el.type === "article")!;
    const bdis = elements(article.props.children)
      .filter((el) => el.type === "bdi")
      .map((el) => String(el.props.children));
    expect(bdis).toContain("Dana, לא נבדק");
    expect(bdis).not.toContain("Dana, not checked");

    store.deleteMeeting(id);
    db.deleteMember(dana);
  });
});

describe("a suggested name in a Hebrew meeting", () => {
  const pageTabs = async (id: number) => {
    const { default: MeetingPage } = await import("@/app/meetings/[id]/page");
    const page = await MeetingPage({ params: Promise.resolve({ id: String(id) }) });
    return elements(page).find((el) => el.type === Tabs)!.props.tabs as { id: string; content: unknown }[];
  };
  const transcriptHtml = (tabs: { id: string; content: unknown }[]) =>
    renderToStaticMarkup(
      elements(tabs.find((t) => t.id === "transcript")!.content).find(
        (el) => typeof el.type === "function" && el.type.name === "TranscriptLines",
      )!,
    );
  /** The timeline above the tabs, in the UI's language. */
  const timelineHtml = async (id: number, lang: "en" | "he") => {
    const { default: MeetingPage } = await import("@/app/meetings/[id]/page");
    const page = await MeetingPage({ params: Promise.resolve({ id: String(id) }) });
    const timeline = elements(page).find((el) => el.type === Timeline)!;
    return renderToStaticMarkup(
      createElement(
        ShellProvider,
        { demo: false, team: [] },
        createElement(StringsProvider, { lang }, createElement(Timeline, timeline.props as never)),
      ),
    );
  };
  const danaVoice = (id: number) => {
    const dana = db.saveMember({
      name: "Dana",
      role: "",
      groupName: "",
      focus: 100,
      jiraAccountId: null,
      githubLogin: null,
      active: true,
    });
    const [voice1] = store.listVoices(id);
    store.nameVoice(voice1!.id, { member: db.listMembers().find((m) => m.id === dana)! });
    db.db().prepare("UPDATE voice SET suggested=1 WHERE id=?").run(voice1!.id);
    return dana;
  };

  it("says לא נבדק in the transcript, as the copied document does, and on the timeline in the UI's language", async () => {
    const id = store.addMeeting(
      { title: "תכנון", day: "2026-01-06", kind: "planning" as const },
      { voices: ["Speaker 1"], lines: [{ voice: 0, at: 0, text: "לכתוב את המסמכים" }], seconds: 10 },
    );
    const dana = danaVoice(id);
    const [voice1] = store.listVoices(id);
    store.addPoint(id, "todo", "לכתוב את המסמכים", voice1!.id);
    db.db().prepare("UPDATE meeting_point SET line=? WHERE meetingId=? AND text=?").run(1, id, "לכתוב את המסמכים");

    const tabs = await pageTabs(id);
    const transcript = transcriptHtml(tabs);
    expect(transcript).toContain('aria-label="Dana, לא נבדק: Change who said line 1"');
    expect(transcript).toContain(">לא נבדק</span>");
    expect(transcript).not.toContain("not checked");
    // The panel's words follow the UI's language, not the meeting's.
    expect(await timelineHtml(id, "en")).toContain(">not checked</span>");
    const hebrew = await timelineHtml(id, "he");
    expect(hebrew).toContain(">לא נבדק</span>");
    expect(hebrew).not.toContain("not checked");

    store.deleteMeeting(id);
    db.deleteMember(dana);
  });

  it("says לא נבדק when the title is English and only the transcript is Hebrew", async () => {
    const id = store.addMeeting(
      { title: "Planning", day: "2026-01-06", kind: "planning" as const },
      { voices: ["Speaker 1"], lines: [{ voice: 0, at: 0, text: "לכתוב את המסמכים" }], seconds: 10 },
    );
    const dana = danaVoice(id);

    const tabs = await pageTabs(id);
    expect(transcriptHtml(tabs)).toContain(">לא נבדק</span>");
    expect(transcriptHtml(tabs)).not.toContain("not checked");

    store.deleteMeeting(id);
    db.deleteMember(dana);
  });

  it("says לא נבדק in the 'Same person as' choices, as the rest of the meeting does", async () => {
    const id = store.addMeeting(
      { title: "תכנון", day: "2026-01-06", kind: "planning" as const },
      { voices: ["Speaker 1", "Speaker 2"], lines: [{ voice: 0, at: 0, text: "לכתוב את המסמכים" }], seconds: 10 },
    );
    const dana = danaVoice(id);

    const tabs = await pageTabs(id);
    const voices = elements(tabs.find((t) => t.id === "summary")!.content).find(
      (el) => typeof el.type === "function" && el.type.name === "Voices",
    )!;
    const html = renderToStaticMarkup(voices);
    expect(html).toContain(">Speaker 1 · Dana, לא נבדק</option>");
    expect(html).not.toContain("not checked");

    store.deleteMeeting(id);
    db.deleteMember(dana);
  });
});

describe("a suggested namesake in Who said this", () => {
  it("offers the suggested voice of a confirmed name as not checked, next to the confirmed voice", async () => {
    const dana = db.saveMember({
      name: "Dana",
      role: "",
      groupName: "",
      focus: 100,
      jiraAccountId: null,
      githubLogin: null,
      active: true,
    });
    const id = store.addMeeting(
      { title: "Planning", day: "2026-01-06", kind: "planning" as const },
      {
        voices: ["Speaker 1", "Speaker 2"],
        lines: [
          { voice: 0, at: 0, text: "Ship the build on Friday." },
          { voice: 1, at: 5, text: "Agreed." },
        ],
        seconds: 10,
      },
    );
    const [voice1, voice2] = store.listVoices(id);
    const member = db.listMembers().find((m) => m.id === dana)!;
    store.nameVoice(voice1!.id, { member });
    store.nameVoice(voice2!.id, { member });
    db.db().prepare("UPDATE voice SET suggested=1 WHERE id=?").run(voice2!.id);

    const { default: MeetingPage } = await import("@/app/meetings/[id]/page");
    const page = await MeetingPage({ params: Promise.resolve({ id: String(id) }) });
    const tabs = elements(page).find((el) => el.type === Tabs)!.props.tabs as {
      id: string;
      content: unknown;
    }[];
    const fix = elements(tabs.find((t) => t.id === "transcript")!.content).find((el) => el.type === FixLines)!;
    expect(fix.props.voices).toEqual([
      { id: voice1!.id, name: "Dana", suggested: false },
      { id: voice2!.id, name: "Dana, not checked", suggested: true },
    ]);

    store.deleteMeeting(id);
    db.deleteMember(dana);
  });

  it("marks each line of a suggested voice, and shows its name again after a confirmed one", async () => {
    const dana = db.saveMember({
      name: "Dana",
      role: "",
      groupName: "",
      focus: 100,
      jiraAccountId: null,
      githubLogin: null,
      active: true,
    });
    const id = store.addMeeting(
      { title: "Planning", day: "2026-01-06", kind: "planning" as const },
      {
        voices: ["Speaker 1", "Speaker 2"],
        lines: [
          { voice: 0, at: 0, text: "Ship the build on Friday." },
          { voice: 1, at: 5, text: "Agreed." },
          { voice: 1, at: 8, text: "I will test it." },
        ],
        seconds: 10,
      },
    );
    const [voice1, voice2] = store.listVoices(id);
    const member = db.listMembers().find((m) => m.id === dana)!;
    store.nameVoice(voice1!.id, { member });
    store.nameVoice(voice2!.id, { member });
    db.db().prepare("UPDATE voice SET suggested=1 WHERE id=?").run(voice2!.id);

    const { default: MeetingPage } = await import("@/app/meetings/[id]/page");
    const page = await MeetingPage({ params: Promise.resolve({ id: String(id) }) });
    const tabs = elements(page).find((el) => el.type === Tabs)!.props.tabs as {
      id: string;
      content: unknown;
    }[];
    const transcript = elements(tabs.find((t) => t.id === "transcript")!.content).find(
      (el) => typeof el.type === "function" && el.type.name === "TranscriptLines",
    )!;
    const [, confirmed, suggested, continued] = renderToStaticMarkup(transcript).split("<li");
    expect(confirmed).not.toContain("not checked");
    expect(suggested).toContain("not checked");
    expect(suggested).toContain('data-who="Dana"');
    expect(suggested).toContain('aria-label="Dana, not checked: Change who said line 2"');
    // Its name follows a confirmed "Dana", so it is shown and not hidden as a continued line.
    expect(suggested).toContain("mt-2");
    expect(suggested).not.toContain("md:opacity-0");
    // A continued line hides its name, and its mark leaves the layout until Find shows it.
    expect(continued).toContain("md:opacity-0");
    expect(continued).toContain("not checked");
    expect(continued).toContain("hidden group-data-found/lines:block");

    store.deleteMeeting(id);
    db.deleteMember(dana);
  });

  it("marks a suggested name that no confirmed voice has as not checked in Who is talking, and keeps its value", async () => {
    const dana = db.saveMember({
      name: "Dana",
      role: "",
      groupName: "",
      focus: 100,
      jiraAccountId: null,
      githubLogin: null,
      active: true,
    });
    const noor = db.saveMember({
      name: "Noor",
      role: "",
      groupName: "",
      focus: 100,
      jiraAccountId: null,
      githubLogin: null,
      active: true,
    });
    const id = store.addMeeting(
      { title: "Planning", day: "2026-01-06", kind: "planning" as const },
      {
        voices: ["Speaker 1", "Speaker 2", "Speaker 3"],
        lines: [
          { voice: 0, at: 0, text: "Ship the build on Friday." },
          { voice: 1, at: 5, text: "Agreed." },
          { voice: 2, at: 8, text: "I will test it." },
        ],
        seconds: 10,
      },
    );
    const [voice1, voice2, voice3] = store.listVoices(id);
    store.nameVoice(voice1!.id, { member: db.listMembers().find((m) => m.id === dana)! });
    store.nameVoice(voice2!.id, { member: db.listMembers().find((m) => m.id === dana)! });
    store.nameVoice(voice3!.id, { member: db.listMembers().find((m) => m.id === noor)! });
    db.db().prepare("UPDATE voice SET suggested=1 WHERE id=?").run(voice2!.id);
    db.db().prepare("UPDATE voice SET suggested=1 WHERE id=?").run(voice3!.id);

    const { default: MeetingPage } = await import("@/app/meetings/[id]/page");
    const page = await MeetingPage({ params: Promise.resolve({ id: String(id) }) });
    const tabs = elements(page).find((el) => el.type === Tabs)!.props.tabs as {
      id: string;
      content: unknown;
    }[];
    const find = elements(tabs.find((t) => t.id === "transcript")!.content).find((el) => el.type === Find)!;
    const html = renderToStaticMarkup(createElement(Find, find.props as never));
    // The label says not checked, but the value stays the bare name, which is what each line's data-who holds.
    expect(html).toContain('<option value="Noor">Noor, not checked</option>');
    expect(html).toContain('<option value="Dana">Dana</option>');

    store.deleteMeeting(id);
    db.deleteMember(dana);
    db.deleteMember(noor);
  });

  it("marks a suggested voice's lane on the timeline, apart from the confirmed lane of the same name", async () => {
    const dana = db.saveMember({
      name: "Dana",
      role: "",
      groupName: "",
      focus: 100,
      jiraAccountId: null,
      githubLogin: null,
      active: true,
    });
    const id = store.addMeeting(
      { title: "Planning", day: "2026-01-06", kind: "planning" as const },
      {
        voices: ["Speaker 1", "Speaker 2"],
        lines: [
          { voice: 0, at: 0, text: "Ship the build on Friday." },
          { voice: 1, at: 5, text: "Agreed." },
        ],
        seconds: 10,
      },
    );
    const [voice1, voice2] = store.listVoices(id);
    const member = db.listMembers().find((m) => m.id === dana)!;
    store.nameVoice(voice1!.id, { member });
    store.nameVoice(voice2!.id, { member });
    db.db().prepare("UPDATE voice SET suggested=1 WHERE id=?").run(voice2!.id);

    const { default: MeetingPage } = await import("@/app/meetings/[id]/page");
    const page = await MeetingPage({ params: Promise.resolve({ id: String(id) }) });
    const timeline = elements(page).find((el) => el.type === Timeline)!;
    const html = renderToStaticMarkup(
      createElement(ShellProvider, { demo: false, team: [] }, createElement(Timeline, timeline.props as never)),
    );
    const rows = html.split('class="flex h-[34px] items-center"').slice(1);
    expect(rows).toHaveLength(2);
    expect(rows[0]).not.toContain("not checked");
    expect(rows[1]).toContain("not checked");

    store.deleteMeeting(id);
    db.deleteMember(dana);
  });
});

describe("the people line under the title", () => {
  it("puts a dot between a confirmed and a suggested name, and keeps a comma in a name apart", async () => {
    const cohen = db.saveMember({
      name: "Cohen, Dana",
      role: "",
      groupName: "",
      focus: 100,
      jiraAccountId: null,
      githubLogin: null,
      active: true,
    });
    const noor = db.saveMember({
      name: "Noor",
      role: "",
      groupName: "",
      focus: 100,
      jiraAccountId: null,
      githubLogin: null,
      active: true,
    });
    const id = store.addMeeting(
      { title: "Planning", day: "2026-01-06", kind: "planning" as const },
      {
        voices: ["Speaker 1", "Speaker 2"],
        lines: [
          { voice: 0, at: 0, text: "Ship the build on Friday." },
          { voice: 1, at: 5, text: "Agreed." },
        ],
        seconds: 10,
      },
    );
    const [voice1, voice2] = store.listVoices(id);
    store.nameVoice(voice1!.id, { member: db.listMembers().find((m) => m.id === cohen)! });
    store.nameVoice(voice2!.id, { member: db.listMembers().find((m) => m.id === noor)! });
    db.db().prepare("UPDATE voice SET suggested=1 WHERE id=?").run(voice2!.id);

    const { default: MeetingPage } = await import("@/app/meetings/[id]/page");
    const page = await MeetingPage({ params: Promise.resolve({ id: String(id) }) });
    const article = found(page, (el) => el.type === "article")!;
    const line = elements(article.props.children).find(
      (el) => el.type === "p" && elements(el.props.children).some((c) => c.type === "bdi"),
    )!;
    expect(renderToStaticMarkup(line)).toContain("<bdi>Cohen, Dana</bdi> · <bdi>Noor, not checked</bdi>");

    store.deleteMeeting(id);
    db.deleteMember(cohen);
    db.deleteMember(noor);
  });
});

describe("the summary document", () => {
  it("is copied and downloaded without the transcript", async () => {
    const id = store.addMeeting(about, {
      voices: ["S1"],
      lines: [{ voice: 0, at: 0, text: "Ship the build on Friday." }],
      seconds: 10,
    });
    store.finishJob("live", id, { summary: "Notes.", missed: 0, points: [] });

    const { default: MeetingPage } = await import("@/app/meetings/[id]/page");
    const page = await MeetingPage({ params: Promise.resolve({ id: String(id) }) });
    const share = found(page, (el) => el.props.markdown !== undefined)!;
    expect(String(share.props.markdown)).toContain("Notes.");
    expect(String(share.props.markdown)).not.toContain("Ship the build on Friday.");
    expect(String(share.props.html)).not.toContain("Ship the build on Friday.");

    store.deleteMeeting(id);
  });
});

describe("a list the summary could not write", () => {
  const transcript = {
    voices: ["Speaker 1"],
    lines: [{ voice: 0, at: 0, text: "Ship the build on Friday." }],
    seconds: 10,
  };
  /** The texts of the paragraphs in a panel of the Summary tab. */
  const panelTexts = async (id: number, title: string) => {
    const { default: MeetingPage } = await import("@/app/meetings/[id]/page");
    const page = await MeetingPage({ params: Promise.resolve({ id: String(id) }) });
    const tabs = elements(page).find((el) => el.type === Tabs)!.props.tabs as {
      id: string;
      content: unknown;
    }[];
    const panel = elements(tabs.find((t) => t.id === "summary")!.content).find((el) => el.props.title === title)!;
    return elements(panel.props.children)
      .filter((el) => el.type === "p")
      .map((el) => String(el.props.children));
  };

  it("says so in the section of the list that could not be written, and only there", async () => {
    const id = store.addMeeting(about, transcript);
    store.finishJob("live", id, { summary: "Notes.", missed: 0, unwritten: "change", points: [] });

    expect(await panelTexts(id, "What to change")).toEqual(["Could not be written. Write the summary again from ⋯."]);
    expect(await panelTexts(id, "Decisions")).toEqual([]);
    store.deleteMeeting(id);
  });

  it("drops the instruction while a new summary is running or the transcript is written again", async () => {
    const id = store.addMeeting(about, transcript);
    store.finishJob("live", id, { summary: "Notes.", missed: 0, unwritten: "change", points: [] });
    store.startJob("live", id, 1, true);

    expect(await panelTexts(id, "What to change")).toEqual(["Could not be written"]);
    store.deleteMeeting(id);
  });

  it("says nothing when the list was written", async () => {
    const id = store.addMeeting(about, transcript);
    store.finishJob("live", id, { summary: "Notes.", missed: 0, points: [] });

    expect(await panelTexts(id, "What to change")).toEqual([]);
    store.deleteMeeting(id);
  });

  it("is cleared when the transcript is written again", async () => {
    const id = store.addMeeting(about, transcript);
    store.finishJob("live", id, { summary: "Notes.", missed: 0, unwritten: "change", points: [] });
    store.saveTranscript("live", id, transcript);

    expect(store.getMeeting(id)?.unwritten).toBe("");
    store.deleteMeeting(id);
  });
});

describe("a point said at 0:00", () => {
  it("says when it was said, and only a line with no time says 'In the transcript'", async () => {
    const id = store.addMeeting(about, {
      voices: ["S1"],
      lines: [
        { voice: 0, at: 0, text: "Ship the build on Friday." },
        { voice: 0, at: null, text: "Agreed." },
      ],
      seconds: 10,
    });
    store.addPoint(id, "todo", "Ship the build");
    store.addPoint(id, "todo", "Tell the team");
    db.db().prepare("UPDATE meeting_point SET line=? WHERE meetingId=? AND text=?").run(1, id, "Ship the build");
    db.db().prepare("UPDATE meeting_point SET line=? WHERE meetingId=? AND text=?").run(2, id, "Tell the team");

    const { default: MeetingPage } = await import("@/app/meetings/[id]/page");
    const page = await MeetingPage({ params: Promise.resolve({ id: String(id) }) });
    const tabs = elements(page).find((el) => el.type === Tabs)!.props.tabs as {
      id: string;
      content: unknown;
    }[];
    const rows = actionRows(tabs);

    expect(rows.map((r) => r.source)).toEqual([
      { href: "#l1", time: "0:00" },
      { href: "#l2", time: "" },
    ]);
    store.deleteMeeting(id);
  });
});

describe("words to fix while the transcript is written again", () => {
  it("shows no underlined words while it is written, and shows them once that has failed", async () => {
    const id = store.addRecording(about, 2);
    store.saveTranscript("live", id, {
      voices: ["Speaker 1"],
      lines: [{ voice: 0, at: 0, text: "Ship the build on Friday." }],
      seconds: 10,
    });
    db.db().prepare("UPDATE meeting SET summary=? WHERE id=?").run("Ship the build on Friday.", id);
    store.addPoint(id, "todo", "Ship the build");
    const { Marked } = await import("@/app/meetings/marked");
    const { default: MeetingPage } = await import("@/app/meetings/[id]/page");
    const summaryTab = async () => {
      const page = await MeetingPage({ params: Promise.resolve({ id: String(id) }) });
      const tabs = elements(page).find((el) => el.type === Tabs)!.props.tabs as {
        id: string;
        content: unknown;
      }[];
      return { page, summary: tabs.find((t) => t.id === "summary")!.content };
    };

    store.setRecording("live", id, { state: "working" });
    const writing = await summaryTab();
    const writingPoints = elements(writing.summary).filter((el) => el.type === Points);
    expect(holds(writing.page, Marked)).toBe(false);
    expect(writingPoints.length).toBeGreaterThan(0);
    expect(writingPoints.every((el) => el.props.known === undefined)).toBe(true);

    store.setRecording("live", id, { state: "failed", message: "Stopped." });
    const failed = await summaryTab();
    const after = elements(failed.summary).filter((el) => el.type === Points);
    expect(holds(failed.page, Marked)).toBe(true);
    expect(after.length).toBeGreaterThan(0);
    expect(after.every((el) => Array.isArray(el.props.known))).toBe(true);

    store.deleteMeeting(id);
  });

  it("shows no underlined words while a summary is written, and shows them once it has stopped or is done", async () => {
    const id = store.addRecording(about, 2);
    store.saveTranscript("live", id, {
      voices: ["Speaker 1"],
      lines: [{ voice: 0, at: 0, text: "Ship the build on Friday." }],
      seconds: 10,
    });
    db.db().prepare("UPDATE meeting SET summary=? WHERE id=?").run("Ship the build on Friday.", id);
    store.addPoint(id, "todo", "Ship the build");
    const { Marked } = await import("@/app/meetings/marked");
    const { default: MeetingPage } = await import("@/app/meetings/[id]/page");
    const summaryTab = async () => {
      const page = await MeetingPage({ params: Promise.resolve({ id: String(id) }) });
      const tabs = elements(page).find((el) => el.type === Tabs)!.props.tabs as {
        id: string;
        content: unknown;
      }[];
      return { page, summary: tabs.find((t) => t.id === "summary")!.content };
    };

    store.startJob("live", id, 1, true);
    const running = await summaryTab();
    const runningPoints = elements(running.summary).filter((el) => el.type === Points);
    expect(holds(running.page, Marked)).toBe(false);
    expect(runningPoints.length).toBeGreaterThan(0);
    expect(runningPoints.every((el) => el.props.known === undefined)).toBe(true);

    store.failJob("live", id, "Stopped.");
    const stopped = await summaryTab();
    const after = elements(stopped.summary).filter((el) => el.type === Points);
    expect(holds(stopped.page, Marked)).toBe(true);
    expect(after.length).toBeGreaterThan(0);
    expect(after.every((el) => Array.isArray(el.props.known))).toBe(true);

    store.startJob("live", id, 1, true);
    expect(holds((await summaryTab()).page, Marked)).toBe(false);
    store.finishJob("live", id, { summary: "Ship it on Friday.", missed: 0, points: [] });
    const finished = await summaryTab();
    const last = elements(finished.summary).filter((el) => el.type === Points);
    expect(holds(finished.page, Marked)).toBe(true);
    expect(last.length).toBeGreaterThan(0);
    expect(last.every((el) => Array.isArray(el.props.known))).toBe(true);

    store.deleteMeeting(id);
  });
});

import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { RecordingPanel } from "@/app/meetings/[id]/recording";
import { toMarkdown } from "@/app/meetings/document";
import { FollowUp } from "@/app/meetings/follow-up";
import { Points } from "@/app/meetings/points";
import { lead } from "@/app/meetings/shared";
import { Notes } from "@/app/people/[id]/notes";
import type { OpenPoint } from "@/lib/meetings/store";

const store = vi.hoisted(() => ({
  openTodos: vi.fn(),
  openQuestions: vi.fn(),
  openChanges: vi.fn(),
  listGuests: vi.fn(() => []),
}));
vi.mock("@/lib/meetings/store", () => store);
// No lead is set and no member is listed, so the "Who are you?" line shows with no names to pick from.
vi.mock("@/lib/db", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/db")>()),
  getSettings: () => ({ me: null }),
  listMembers: () => [],
}));
vi.mock("@/app/meetings/actions", () => ({ createPoint: vi.fn(), removePoint: vi.fn(), tickPoint: vi.fn() }));
vi.mock("@/app/people/[id]/actions", () => ({ createNote: vi.fn(), removeNote: vi.fn(), tickNote: vi.fn() }));
const copies = vi.hoisted(() => [] as string[]);
vi.mock("@/app/standup/copy", () => ({
  CopyButton: ({ text }: { text: string }) => {
    copies.push(text);
    return null;
  },
}));

vi.mock("@/app/meetings/recorder", () => ({
  useRecorder: () => ({
    id: 1,
    status: "on",
    seconds: 6,
    saved: 0,
    level: 0.1,
    words: "בדקנו את ה-staging. pull requests חיכו".split(" "),
    problem: "",
    lines: [{ at: 0, text: "בדקנו את ה-staging. pull requests חיכו" }],
    now: "",
    blocks: [],
    marks: [],
  }),
  mark: vi.fn(),
  pause: vi.fn(),
  stop: vi.fn(),
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: () => {}, replace: () => {} }) }));

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");

const HEBREW = "לבדוק את הפריסה לפני יום חמישי";
// 46 Latin letters against 25 Hebrew ones: on its own it reads left to right, in its meeting right to left.
const ENGLISH = "Who owns the rollback plan for the new release pipeline?";

function point(o: Partial<OpenPoint> & Pick<OpenPoint, "id" | "meetingId" | "text">): OpenPoint {
  return {
    kind: "todo",
    voiceId: null,
    memberId: null,
    owner: "",
    line: null,
    auto: false,
    done: false,
    title: "Sprint review",
    day: "2026-12-01",
    meetingKind: "retro",
    who: "",
    mine: null,
    bucket: "mine",
    ...o,
  };
}

function open({
  todos = [],
  questions = [],
  changes = [],
}: {
  todos?: OpenPoint[];
  questions?: OpenPoint[];
  changes?: OpenPoint[];
}) {
  store.openTodos.mockReturnValue(todos);
  store.openQuestions.mockReturnValue(questions);
  store.openChanges.mockReturnValue(changes);
}

const render = () => renderToStaticMarkup(createElement(FollowUp, { title: "For your next meeting" }));
const count = (html: string, s: string) => html.split(s).length - 1;

describe("meeting direction", () => {
  it("sets the direction on the list of points, as given", () => {
    const rows = [{ id: 1, text: HEBREW, who: "", done: false, source: null }];
    const props = { rows, tick: false, remove: false, from: "live" as const };
    const rtl = renderToStaticMarkup(createElement(Points, { ...props, dir: "rtl" }));
    const ltr = renderToStaticMarkup(createElement(Points, { ...props, dir: "ltr" }));
    expect(rtl).toContain('<ul dir="rtl"');
    expect(ltr).toContain('<ul dir="ltr"');
  });

  it("names a said-at link by the text it shows, so speech control can reach it", () => {
    const rows = [{ id: 1, text: HEBREW, who: "", done: false, source: { href: "#l3", time: "0:39" } }];
    const html = renderToStaticMarkup(
      createElement(Points, { rows, tick: false, remove: false, dir: "rtl", from: "live" }),
    );
    const link = html.match(/<a href="#l3"[^>]*>[^<]*<\/a>/)?.[0] ?? "";
    expect(link).toContain(">Said at 0:39</a>");
    expect(link).not.toContain("aria-label");
  });

  it("leaves panel and headings left to right, and only the meeting's lines follow Hebrew", () => {
    open({ todos: [point({ id: 1, meetingId: 1, text: HEBREW })] });
    const html = render();
    expect(html).toContain("My to-dos");
    // Only the meeting link line and the list of points may carry the direction; a wrapper, heading or button may not.
    const tags = [...html.matchAll(/<(\w+) dir="rtl"/g)].map((m) => m[1]);
    expect(tags).toContain("p");
    expect(tags).toContain("ul");
    expect(tags.every((t) => t === "p" || t === "ul" || t === "bdi")).toBe(true);
  });

  it("reads each meeting in its own direction", () => {
    open({
      todos: [
        point({ id: 1, meetingId: 1, text: HEBREW }),
        point({ id: 2, meetingId: 2, text: "Ship the release notes", title: "Retro" }),
      ],
    });
    const html = render();
    const [pRtl, pLtr] = [html.indexOf('<p dir="rtl"'), html.indexOf('<p dir="ltr"')];
    const [uRtl, uLtr] = [html.indexOf('<ul dir="rtl"'), html.indexOf('<ul dir="ltr"')];
    expect(count(html, '<p dir="rtl"')).toBe(1);
    expect(count(html, '<p dir="ltr"')).toBe(1);
    expect(pRtl < uRtl && uRtl < pLtr && pLtr < uLtr).toBe(true);
  });

  it("gives a meeting the same direction under every heading", () => {
    open({
      todos: [point({ id: 1, meetingId: 1, text: HEBREW })],
      questions: [point({ id: 2, meetingId: 1, kind: "question", text: ENGLISH })],
    });
    const html = render();
    expect(html).toContain("Open questions");
    expect(count(html, '<p dir="rtl"')).toBe(2);
    expect(count(html, '<ul dir="rtl"')).toBe(2);
    expect(html).not.toContain('<p dir="ltr"');
    expect(html).not.toContain('<ul dir="ltr"');
  });

  it("renders nothing when no meeting left anything open", () => {
    open({});
    expect(render()).toBe("");
  });

  it("keeps the meeting page's English panels left to right, and gives each text its own direction", () => {
    const page = read("../src/app/meetings/[id]/page.tsx");
    expect(page).not.toContain("<div dir={dir}");
    expect(page).toContain("rtl:me-auto rtl:ms-0");
    expect(read("../src/app/meetings/[id]/review.tsx")).toContain("<bdi dir={dirOf(r.text)}>{shown(r.text)}</bdi>");
  });

  it("draws the summary and the transcript through shown()", () => {
    const page = read("../src/app/meetings/[id]/page.tsx");
    // The summary's words can be fixed one by one, so it is drawn by Marked, which draws through shown().
    expect(page).toContain("<Marked text={m.summary}");
    expect(read("../src/app/meetings/marked.tsx")).toContain("tokens(shown(text)");
    expect(read("../src/app/meetings/[id]/find.tsx")).toContain("{shown(line.text)}");
  });

  it("copies open points as they are drawn, with the marks shown() adds", () => {
    open({ todos: [point({ id: 1, meetingId: 1, text: "בדקנו את ה-staging. pull requests חיכו" })] });
    render();
    expect(copies.at(-1)).toContain("- בדקנו את ה-\u2060staging.\u200f pull requests חיכו");
  });

  it("marks the end of a Hebrew text before the name that follows it when copied", () => {
    open({ todos: [point({ id: 1, meetingId: 1, text: "בדקנו את ה-staging.", who: "Dana" })] });
    render();
    expect(copies.at(-1)).toContain("- בדקנו את ה-\u2060staging.\u200f (Dana)");
  });

  it("copies a Hebrew point that starts in English right to left", () => {
    open({ todos: [point({ id: 1, meetingId: 1, text: "PR 12 מחכה לסקירה." })] });
    render();
    expect(copies.at(-1)).toContain("- \u200fPR 12 מחכה לסקירה.");
  });

  it("marks a plain line only when its first letter would read it the other way", () => {
    expect(lead("PR 12 מחכה לסקירה.", "rtl")).toBe("\u200fPR 12 מחכה לסקירה.");
    expect(lead("מחכה לסקירה של PR 12", "rtl")).toBe("מחכה לסקירה של PR 12");
    expect(lead("בדיקה של staging", "ltr")).toBe("\u200eבדיקה של staging");
    expect(lead("Check the staging", "ltr")).toBe("Check the staging");
  });

  it("copies the meeting's summary and points as they are drawn", () => {
    const md = toMarkdown({
      lang: "he",
      title: "סיכום",
      day: "",
      people: [],
      summary: "PR 12 מחכה לסקירה.",
      items: [{ kind: "todo", text: "בדקנו את ה-staging. pull requests חיכו", who: "", day: "", done: false }],
    });
    expect(md).toContain("\u200fPR 12 מחכה לסקירה.");
    expect(md).toContain("- בדקנו את ה-\u2060staging.\u200f pull requests חיכו");
  });

  it("keeps a Hebrew prefix on the line with its English term in a meeting's title under My to-dos", () => {
    open({ todos: [point({ id: 1, meetingId: 1, text: HEBREW, title: "סיכום ה-billing ב-API" })] });
    const html = render();
    expect(html).toContain("ה-\u2060billing ב-\u2060API");
    expect(html).not.toContain("ה-billing");
  });

  it("keeps a Hebrew prefix on the line with its English term in a person's note", () => {
    const notes = [{ id: 1, memberId: 1, day: "2026-12-01", text: "סיכום ה-billing ב-API", done: false }];
    const html = renderToStaticMarkup(createElement(Notes, { memberId: 1, notes, mode: "live" }));
    expect(html).toContain("סיכום ה-\u2060billing ב-\u2060API");
    expect(html).not.toContain("ה-billing");
  });

  it("draws the meeting's heading, the meetings list and the search headings through shown()", () => {
    expect(read("../src/app/meetings/[id]/page.tsx")).toContain("title={shown(m.title)}");
    expect(read("../src/app/meetings/library.tsx")).toContain("<bdi>{shown(m.title)}</bdi>");
    expect(read("../src/app/meetings/page.tsx")).toContain("<bdi>{shown(h.title)}</bdi>");
  });

  it("draws the live words through shown(), so a Hebrew stop stays before the English after it", () => {
    const html = renderToStaticMarkup(
      createElement(RecordingPanel, {
        rec: { meetingId: 1, state: "recording", people: 0, stage: "", share: 0, message: "" },
        seconds: 6,
        from: "live",
        title: "Sprint review",
        day: "2026-12-01",
        today: "2026-12-01",
      }),
    );
    expect(html).toContain(">בדקנו את ה-\u2060staging.\u200f pull requests חיכו</p>");
    expect(html).not.toContain("ה-staging.");
  });
});

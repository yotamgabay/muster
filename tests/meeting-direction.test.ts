import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { FollowUp } from "@/app/meetings/follow-up";
import { Points } from "@/app/meetings/points";
import type { OpenPoint } from "@/lib/meetings/store";

const store = vi.hoisted(() => ({ openTodos: vi.fn(), openQuestions: vi.fn(), openChanges: vi.fn() }));
vi.mock("@/lib/meetings/store", () => store);
vi.mock("@/app/meetings/actions", () => ({ createPoint: vi.fn(), removePoint: vi.fn(), tickPoint: vi.fn() }));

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
    const rtl = renderToStaticMarkup(createElement(Points, { rows, tick: false, remove: false, dir: "rtl" }));
    const ltr = renderToStaticMarkup(createElement(Points, { rows, tick: false, remove: false, dir: "ltr" }));
    expect(rtl).toContain('<ul dir="rtl"');
    expect(ltr).toContain('<ul dir="ltr"');
  });

  it("leaves panel and headings left to right, and only the meeting's lines follow Hebrew", () => {
    open({ todos: [point({ id: 1, meetingId: 1, text: HEBREW })] });
    const html = render();
    expect(html).toContain("Still to do");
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

  it("keeps the meeting page's panels left to right and sets the direction on its lists", () => {
    const page = read("../src/app/meetings/[id]/page.tsx");
    expect(page).not.toContain("<div dir={dir}");
    expect(page).toMatch(/<Points[^>]*dir=\{dir\}/);
    expect(page).toContain("rtl:ml-auto rtl:mr-0");
  });

  it("draws the summary and the transcript through shown()", () => {
    const page = read("../src/app/meetings/[id]/page.tsx");
    expect(page).toContain("{shown(m.summary)}");
    expect(page).toContain("{shown(l.text)}");
  });
});

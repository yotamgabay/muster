import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import { RecordingPanel } from "@/app/meetings/[id]/recording";
import type { Recording } from "@/lib/types";

const recorder = vi.hoisted(() => ({ status: "on" as string }));

vi.mock("@/app/meetings/recorder", () => ({
  useRecorder: () => ({
    id: 1,
    status: recorder.status,
    seconds: 5,
    saved: 0,
    level: 0,
    words: undefined,
    problem: "",
    lines: [],
    now: "",
    blocks: [],
    marks: [],
  }),
  pause: vi.fn(),
  stop: vi.fn(),
}));
vi.mock("@/app/meetings/actions", () => ({ startTranscript: vi.fn(), stopTranscript: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));

/** The class names of the dot beside the clock, one entry per name so that `dark:animate-pulse` is not `animate-pulse`. */
function dot(status: string): string[] {
  recorder.status = status;
  const html = renderToStaticMarkup(
    createElement(RecordingPanel, {
      title: "Sprint review",
      day: "Mon 29 Dec",
      today: "Mon 29 Dec",
      rec: { meetingId: 1 } as Recording,
      seconds: 5,
      from: "live",
    }),
  );
  const cls = html.match(/role="timer"[^>]*>\s*<span aria-hidden="true" class="([^"]*)"/)?.[1];
  expect(cls).toBeDefined();
  return (cls ?? "").split(" ");
}

it("draws a solid accent dot while recording, without any pulse", () => {
  const cls = dot("on");
  expect(cls).toContain("bg-accent");
  expect(cls.some((c) => c.includes("animate-pulse"))).toBe(false);
});

it.each(["paused", "saving"])("draws a hollow dot while %s", (status) => {
  const cls = dot(status);
  expect(cls).toContain("border-2");
  expect(cls).toContain("border-dim");
  expect(cls).not.toContain("bg-accent");
  expect(cls).not.toContain("animate-pulse");
});

/** The class names of the current step's dot in the Working view, and the markup of the whole list. */
function stepDots(): { current: string[]; html: string } {
  recorder.status = "on";
  const html = renderToStaticMarkup(
    createElement(RecordingPanel, {
      title: "Sprint review",
      day: "Mon 29 Dec",
      today: "Mon 29 Dec",
      rec: { meetingId: 2, state: "working", stage: "words", share: 0, people: 2 } as Recording,
      seconds: 5,
      from: "live",
    }),
  );
  const current = /aria-current="step"[^>]*>\s*<span aria-hidden="true" class="[^"]*">\s*<span class="([^"]*)"/;
  const cls = html.match(current)?.[1];
  expect(cls).toBeDefined();
  return { current: (cls ?? "").split(" "), html };
}

it("draws a solid step dot in light mode, pulsing only in dark mode", () => {
  const { current } = stepDots();
  expect(current).toContain("bg-brand");
  expect(current).toContain("dark:animate-pulse");
  expect(current).toContain("dark:motion-reduce:animate-none");
  expect(current).not.toContain("animate-pulse");
  expect(current).not.toContain("motion-reduce:animate-none");
});

it("draws the step still to come as a plain grey dot", () => {
  const { html } = stepDots();
  expect(html).toContain('class="size-2 rounded-full bg-line"');
});

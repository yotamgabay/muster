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
  }),
  pause: vi.fn(),
  stop: vi.fn(),
}));
vi.mock("@/app/meetings/actions", () => ({ startTranscript: vi.fn(), stopTranscript: vi.fn() }));

/** The class names of the dot beside the heading, one entry per name so that `dark:animate-pulse` is not `animate-pulse`. */
function dot(status: string): string[] {
  recorder.status = status;
  const html = renderToStaticMarkup(
    createElement(RecordingPanel, { rec: { meetingId: 1 } as Recording, seconds: 5, from: "live" }),
  );
  const cls = html.match(/<h2[^>]*>\s*<span aria-hidden="true" class="([^"]*)"/)?.[1];
  expect(cls).toBeDefined();
  return (cls ?? "").split(" ");
}

it("draws a solid accent dot while recording, pulsing only in dark mode", () => {
  const cls = dot("on");
  expect(cls).toContain("bg-accent");
  expect(cls).toContain("dark:animate-pulse");
  expect(cls).toContain("dark:motion-reduce:animate-none");
  expect(cls).not.toContain("animate-pulse");
  expect(cls).not.toContain("motion-reduce:animate-none");
});

it.each(["paused", "saving"])("draws a hollow dot while %s", (status) => {
  const cls = dot(status);
  expect(cls).toContain("border-2");
  expect(cls).toContain("border-dim");
  expect(cls).not.toContain("bg-accent");
  expect(cls).not.toContain("animate-pulse");
});

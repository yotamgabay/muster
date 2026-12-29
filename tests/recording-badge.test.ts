import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { RecorderBadge } from "@/app/meetings/recorder-badge";
import { ShellProvider } from "@/components/shell-context";

const recorder = vi.hoisted(() => ({ status: "on" }));

vi.mock("@/app/meetings/recorder", () => ({
  useRecorder: () => ({ id: 3, status: recorder.status, seconds: 5, problem: "" }),
}));

const render = (demo: boolean, child: ReactNode) =>
  renderToStaticMarkup(createElement(ShellProvider, { demo, team: [] }, child));

describe("RecorderBadge", () => {
  beforeEach(() => {
    recorder.status = "on";
  });

  it("does not ask to switch to stop while the recording is already saving on the sample team", () => {
    recorder.status = "saving";
    const html = render(true, createElement(RecorderBadge));
    expect(html).toContain("Saving");
    expect(html).not.toContain("Switch to your own data to stop");
  });

  it("links to the recording on your own data", () => {
    const html = render(false, createElement(RecorderBadge));
    expect(html).toContain('href="/meetings/3"');
    expect(html).not.toContain("Switch to your own data to stop");
  });

  it("on the sample team links to Settings, since the recording is in your own data", () => {
    const html = render(true, createElement(RecorderBadge));
    expect(html).toContain('href="/settings"');
    expect(html).toContain("Switch to your own data to stop");
    expect(html).not.toContain("/meetings/3");
  });

  it("draws the dot in the colour made for the dark top bar", () => {
    const html = render(false, createElement(RecorderBadge));
    expect(html).toContain("bg-spark");
    expect(html).not.toContain("bg-accent");
  });

  it("draws the dot without any pulse while recording", () => {
    const html = render(false, createElement(RecorderBadge));
    expect(html).not.toContain("animate-pulse");
  });

  it("shows the time while on, and reads the word Recording out", () => {
    recorder.status = "on";
    const html = render(false, createElement(RecorderBadge));
    expect(html).toContain("<span>0:05</span>");
    expect(html).toContain('<span class="sr-only">Recording</span>');
    expect(html).not.toContain("<span>Recording</span>");
  });

  it("shows Paused as the visible word, and reads the time out", () => {
    recorder.status = "paused";
    const html = render(false, createElement(RecorderBadge));
    expect(html).toContain("<span>Paused</span>");
    expect(html).toContain('<span class="sr-only">0:05</span>');
    expect(html).not.toContain("<span>0:05</span>");
  });
});

import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { RecorderBadge } from "@/app/meetings/recorder-badge";
import { ShellProvider } from "@/components/shell-context";

vi.mock("@/app/meetings/recorder", () => ({
  useRecorder: () => ({ id: 3, status: "on", seconds: 5, problem: "" }),
}));

const render = (demo: boolean, child: ReactNode) =>
  renderToStaticMarkup(createElement(ShellProvider, { demo, team: [] }, child));

describe("RecorderBadge", () => {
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
});

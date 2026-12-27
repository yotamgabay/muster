import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { NewMeeting } from "@/app/meetings/new-meeting";
import { RecorderBadge } from "@/app/meetings/recorder-badge";
import { ShellProvider } from "@/components/shell-context";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: () => {}, replace: () => {} }) }));
vi.mock("@/app/meetings/actions", () => ({ importMeeting: vi.fn() }));
vi.mock("@/app/meetings/recorder", () => ({
  useRecorder: () => ({ id: 3, status: "on", seconds: 5, problem: "" }),
  record: vi.fn(),
  sendFile: vi.fn(),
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

describe("NewMeeting while a meeting is recorded", () => {
  it("links to the recording on your own data", () => {
    const html = render(false, createElement(NewMeeting, { today: "2026-12-27" }));
    expect(html).toContain('href="/meetings/3"');
    expect(html).not.toContain("Switch to your own data to stop it");
  });

  it("on the sample team links to Settings to switch back", () => {
    const html = render(true, createElement(NewMeeting, { today: "2026-12-27" }));
    expect(html).toContain('href="/settings"');
    expect(html).toContain("Switch to your own data to stop it");
    expect(html).not.toContain("/meetings/3");
  });
});

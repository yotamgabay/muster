import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { Deleting } from "@/app/meetings/[id]/deleting";

vi.mock("@/app/meetings/recorder", () => ({
  useRecorder: () => ({ id: 1, status: "on" }),
}));
vi.mock("@/app/meetings/actions", () => ({ removeMeeting: vi.fn(), removeSound: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ replace: () => {} }) }));

const render = (from: "demo" | "live") =>
  renderToStaticMarkup(createElement(Deleting, { meetingId: 1, sound: false, from }));

describe("Deleting", () => {
  it("on the sample team shows Delete while your own meeting with the same number is recorded", () => {
    expect(render("demo")).toContain("Delete meeting");
  });

  it("on your own data hides Delete while that meeting is recorded", () => {
    expect(render("live")).toBe("");
  });
});

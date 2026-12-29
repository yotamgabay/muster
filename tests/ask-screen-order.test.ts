import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import { AskScreen } from "@/components/ask-panel";
import { en } from "@/strings/en";

// The real AskScreen is rendered to markup, so the order is that of the screen itself, not of a stand-in.
vi.mock("next/navigation", () => ({ useRouter: () => ({}) }));
vi.mock("@/app/meetings/recorder", async (original) => ({
  ...(await original<typeof import("@/app/meetings/recorder")>()),
  useRecorder: () => ({ id: 0, status: "idle" }),
}));
vi.mock("@/components/shell-context", () => ({ useDemo: () => false, DemoNotice: () => null }));
vi.mock("@/components/strings", () => ({ useStrings: () => en }));
vi.mock("@/components/monkey", () => ({ useShlomi: () => ({ tour: [] }), MonkeyArt: () => null }));

it("shows the header, then the answer's status, the chips, and the box last", () => {
  const reach = { historyDays: 30, synced: 30 };
  const html = renderToStaticMarkup(createElement(AskScreen, { members: [], meetings: [], tickets: [], reach }));
  // The first answer status is "Looking…" (no answer yet); the first <summary> is the first chip menu.
  const parts = ["<h1", `${en.ask.name}</h1>`, en.ask.looking, "<summary", "<form", en.ask.placeholder];
  const at = parts.map((part) => html.indexOf(part));
  expect(at.every((i) => i >= 0)).toBe(true);
  expect(at).toEqual([...at].sort((a, b) => a - b));
  expect(html).not.toContain('dir="ltr"');
});

import type { ReactElement } from "react";
import { beforeEach, expect, it, vi } from "vitest";

// There is no DOM here, so VoiceName is called by hand, with stubbed hooks, as guest-suggestion.test.ts does. Its state lives
// in slots, which the mocked hooks reuse. A transition runs at once, so the save starts as soon as the select changes.
const hooks = vi.hoisted(() => ({
  slots: [] as unknown[],
  cursor: 0,
}));
vi.mock("react", async (original) => ({
  ...(await original<typeof import("react")>()),
  useId: () => "list",
  useState: (init: unknown) => {
    const i = hooks.cursor++;
    if (!(i in hooks.slots)) hooks.slots[i] = init;
    const set = (v: unknown) => {
      hooks.slots[i] = typeof v === "function" ? (v as (prev: unknown) => unknown)(hooks.slots[i]) : v;
    };
    return [hooks.slots[i], set];
  },
  useTransition: () => [false, (run: () => unknown) => void run()],
}));
vi.mock("@/app/meetings/actions", () => ({
  confirmVoice: vi.fn(),
  mergeVoices: vi.fn(),
  removeSuggestion: vi.fn(),
  setVoice: vi.fn(async () => ({ ok: true, message: "" })),
}));
// The words come from a context that a hand-called component cannot read: English, as the default, is used.
vi.mock("@/components/strings", async () => {
  const { en } = await import("@/strings/en");
  return { useStrings: () => en };
});

type Props = Record<string, unknown> & { children?: unknown };

/** Every element in a tree, parents before children. */
function elements(node: unknown): ReactElement<Props>[] {
  if (Array.isArray(node)) return node.flatMap(elements);
  if (typeof node !== "object" || node === null || !("props" in node)) return [];
  const el = node as ReactElement<Props>;
  return [el, ...elements(el.props.children)];
}

beforeEach(() => {
  hooks.slots = [];
  hooks.cursor = 0;
});

/** Lets the save and its state updates settle. */
const settle = () => new Promise((done) => setTimeout(done, 0));

/** A voice with no name yet, drawn with one team member, as the page does. */
async function unnamedVoice() {
  const { VoiceName } = await import("@/app/meetings/[id]/voices");
  const voice = { id: 1, label: "Speaker 1", memberId: null, name: "", guestId: null, suggested: false, quotes: [] };
  const team = [{ id: 5, name: "Dana" }];
  // The saved choice is "Choose a person", and no error is showing yet.
  hooks.slots = ["", "", ""];
  hooks.cursor = 0;
  return elements(VoiceName({ voice, team, guests: [], from: "live" }));
}

/** Picks Dana in the select, then draws the page again, as a fresh render would. */
async function pickDana() {
  const first = await unnamedVoice();
  const select = first.find((el) => el.props["aria-label"] === "Who is Speaker 1?");
  if (select === undefined) throw new Error("The page has no select");
  const onChange = select.props.onChange as (e: { target: { value: string } }) => void;
  onChange({ target: { value: "5" } });
  await settle();
  hooks.cursor = 0;
  const { VoiceName } = await import("@/app/meetings/[id]/voices");
  const voice = { id: 1, label: "Speaker 1", memberId: null, name: "", guestId: null, suggested: false, quotes: [] };
  return elements(VoiceName({ voice, team: [{ id: 5, name: "Dana" }], guests: [], from: "live" }));
}

it("puts the select back to the saved choice when the server refuses the pick", async () => {
  const { setVoice } = await import("@/app/meetings/actions");
  vi.mocked(setVoice).mockResolvedValueOnce({ ok: false, message: "That person is no longer on the team." });
  const out = await pickDana();
  const select = out.find((el) => el.props["aria-label"] === "Who is Speaker 1?");
  expect(select?.props.value).toBe("");
  const alert = out.find((el) => el.props.role === "alert");
  expect(alert?.props.children).toBe("That person is no longer on the team.");
});

it("puts the select back to the saved choice when the save throws", async () => {
  const { setVoice } = await import("@/app/meetings/actions");
  vi.mocked(setVoice).mockRejectedValueOnce(new Error("Troop is down"));
  const out = await pickDana();
  const select = out.find((el) => el.props["aria-label"] === "Who is Speaker 1?");
  expect(select?.props.value).toBe("");
  const alert = out.find((el) => el.props.role === "alert");
  expect(alert?.props.children).toBe("Not saved. Is Troop still running?");
});

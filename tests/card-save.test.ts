import { isValidElement, type ReactElement } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Result } from "@/app/settings/actions";
import { GithubForm } from "@/app/settings/connections";
import { SaveForm, Status } from "@/app/settings/form";
import { Button } from "@/components/ui";

// There is no DOM here, so the components are called by hand. Each render keeps its state in a slot array, which the mocked hooks reuse.
const hooks = vi.hoisted(() => ({ slots: [] as unknown[], cursor: 0 }));
vi.mock("react", async (original) => ({
  ...(await original<typeof import("react")>()),
  useState: (init: unknown) => {
    const slots = hooks.slots;
    const i = hooks.cursor++;
    if (!(i in slots)) slots[i] = init;
    const set = (v: unknown) => {
      slots[i] = typeof v === "function" ? (v as (prev: unknown) => unknown)(slots[i]) : v;
    };
    return [slots[i], set];
  },
  useRef: (init: unknown) => {
    const slots = hooks.slots;
    const i = hooks.cursor++;
    if (!(i in slots)) slots[i] = { current: init };
    return slots[i];
  },
  useTransition: () => {
    const slots = hooks.slots;
    const i = hooks.cursor++;
    if (!(i in slots)) slots[i] = false;
    const start = (f: () => Promise<unknown>) => {
      slots[i] = true;
      f().finally(() => {
        slots[i] = false;
      });
    };
    return [slots[i], start];
  },
}));
const mocks = vi.hoisted(() => ({
  refresh: vi.fn(),
  saveGithubConnection: vi.fn(),
  saveJiraConnection: vi.fn(),
  removeToken: vi.fn(),
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: mocks.refresh }) }));
// Called by hand, there is no context to read the words from.
vi.mock("@/components/strings", async () => {
  const { en } = await import("@/strings/en");
  return { useStrings: () => en };
});
vi.mock("@/app/settings/actions", () => ({
  saveGithubConnection: mocks.saveGithubConnection,
  saveJiraConnection: mocks.saveJiraConnection,
  removeToken: mocks.removeToken,
}));

type Node = ReactElement<Record<string, unknown>>;

function render<T>(component: () => T, slots: unknown[]): T {
  hooks.slots = slots;
  hooks.cursor = 0;
  return component();
}

function elements(node: unknown): Node[] {
  if (Array.isArray(node)) return node.flatMap((n) => elements(n));
  if (!isValidElement<Record<string, unknown>>(node)) return [];
  return [node, ...elements(node.props.children)];
}

function text(node: unknown): string {
  if (typeof node === "string") return node;
  if (Array.isArray(node)) return node.map((n) => text(n)).join("");
  if (isValidElement<{ children?: unknown }>(node)) return text(node.props.children);
  return "";
}

/** The button that reads `label` on screen right now. */
function button(root: unknown, label: string): Node {
  const found = elements(root).find((el) => el.type === Button && text(el.props.children) === label);
  if (!found) throw new Error(`No button reads "${label}"`);
  return found;
}

/** What the status line shows: the message of its result, or nothing. */
function shown(root: unknown): string | undefined {
  const status = elements(root).find((el) => el.type === Status);
  return (status?.props.result as Result | null | undefined)?.message;
}

/** Calls a handler the form or button was given, as the browser would. */
function call(node: Node, prop: string, ...args: unknown[]) {
  (node.props[prop] as (...a: unknown[]) => unknown)(...args);
}

const submitEvent = { preventDefault() {}, currentTarget: { reset() {}, elements: { namedItem: () => null } } };
const settle = () => new Promise((done) => setTimeout(done, 0));

let asked: { resolve: (value: unknown) => void; reject: (reason: Error) => void }[] = [];
/** Answers the nth request Muster was asked (a check or a sync), as the server would. */
const pendingAsk = (n: number) => {
  const request = asked[n];
  if (!request) throw new Error(`Muster was not asked request ${n}`);
  return request;
};
const answer = (n: number, result: Result) => pendingAsk(n).resolve({ json: async () => result });

let ghSlots: unknown[] = [];
let cardSlots: unknown[] = [];
let saveSlots: unknown[] = [];
let connection: Node;

/** The GitHub card as it is on screen right now. */
const card = (): Node =>
  render(() => (connection.type as (p: Record<string, unknown>) => Node)(connection.props), cardSlots);

const llmSave = vi.fn(
  (_form: FormData): Promise<Result> => Promise.resolve({ ok: true, message: "Saved.", saved: true }),
);
/** The LiteLLM form on screen right now, with a check after each save. */
const llmForm = (): Node =>
  render(() => SaveForm({ action: llmSave, check: true, label: "Save and check", children: null }), saveSlots);

beforeEach(() => {
  asked = [];
  for (const m of Object.values(mocks)) m.mockReset();
  mocks.saveGithubConnection.mockResolvedValue({ ok: true, message: "GitHub saved." });
  llmSave.mockReset();
  llmSave.mockResolvedValue({ ok: true, saved: true, message: "Saved." });
  vi.stubGlobal(
    "FormData",
    class {
      set() {}
      get() {
        return null;
      }
    },
  );
  vi.stubGlobal(
    "fetch",
    vi.fn(() => new Promise((resolve, reject) => asked.push({ resolve, reject }))),
  );
  // Each card keeps its own state, as on the page; the GitHub card's form ref gets a stand-in element.
  ghSlots = [];
  connection = render(
    () => GithubForm({ host: "github.com", auth: "cli", repos: [], saved: false, last: null }),
    ghSlots,
  );
  cardSlots = [];
  saveSlots = [];
  const first = card();
  (first.props.ref as { current: unknown }).current = { elements: { namedItem: () => null } };
});
afterEach(() => vi.unstubAllGlobals());

it("1: while a GitHub check waits, Save is free and Check connection reads Checking…", () => {
  call(button(card(), "Check connection"), "onClick");
  expect(asked).toHaveLength(1);
  expect(button(card(), "Checking…").props.disabled).toBe(true);
  expect(button(card(), "Save").props.disabled).toBe(false);
});

it("2: saving frees Check connection again and shows the save's message", async () => {
  call(button(card(), "Check connection"), "onClick");
  call(card(), "onSubmit", submitEvent);
  await vi.waitFor(() => expect(button(card(), "Check connection").props.disabled).toBe(false));
  expect(mocks.saveGithubConnection).toHaveBeenCalledTimes(1);
  expect(button(card(), "Check connection").props.children).toBe("Check connection");
  expect(shown(card())).toBe("GitHub saved.");
});

it("3: the old GitHub check's late answer does not replace the save's message", async () => {
  call(button(card(), "Check connection"), "onClick");
  call(card(), "onSubmit", submitEvent);
  await vi.waitFor(() => expect(button(card(), "Check connection").props.disabled).toBe(false));
  answer(0, { ok: true, message: "Connected to github.com as ann." });
  await settle();
  expect(shown(card())).toBe("GitHub saved.");
});

it("4: while a sync waits, Save is disabled", async () => {
  call(button(card(), "Sync now"), "onClick");
  await vi.waitFor(() => expect(asked).toHaveLength(1));
  expect(button(card(), "Syncing…").props.disabled).toBe(true);
  expect(button(card(), "Save").props.disabled).toBe(true);
});

it("5: while a LiteLLM check waits, its button stays enabled and the status says so", async () => {
  call(llmForm(), "onSubmit", submitEvent);
  await vi.waitFor(() => expect(asked).toHaveLength(1));
  expect(button(llmForm(), "Save and check").props.disabled).toBe(false);
  expect(shown(llmForm())).toBe("Saved. Checking the server…");
});

it("6: saving again starts a second check; the first late answer changes nothing, the second is shown", async () => {
  call(llmForm(), "onSubmit", submitEvent);
  await vi.waitFor(() => expect(asked).toHaveLength(1));
  call(llmForm(), "onSubmit", submitEvent);
  await vi.waitFor(() => expect(asked).toHaveLength(2));
  answer(0, { ok: true, message: "Connected to llm.example.com." });
  await settle();
  expect(shown(llmForm())).toBe("Saved. Checking the server…");
  answer(1, { ok: true, message: "Connected to llm.example.com." });
  await settle();
  expect(shown(llmForm())).toBe("Connected to llm.example.com.");
});

it("7: a refused second save shows its message, and the first check's late answer does not replace it", async () => {
  call(llmForm(), "onSubmit", submitEvent);
  await vi.waitFor(() => expect(asked).toHaveLength(1));
  llmSave.mockResolvedValueOnce({ ok: false, message: "Enter the address of your LiteLLM server." });
  call(llmForm(), "onSubmit", submitEvent);
  await vi.waitFor(() => expect(shown(llmForm())).toBe("Enter the address of your LiteLLM server."));
  expect(button(llmForm(), "Save and check").props.disabled).toBe(false);
  answer(0, { ok: true, message: "Connected to llm.example.com." });
  await settle();
  expect(shown(llmForm())).toBe("Enter the address of your LiteLLM server.");
});

it("8: a check with no newer action still shows its answer", async () => {
  call(button(card(), "Check connection"), "onClick");
  answer(0, { ok: true, message: "Connected to github.com as ann." });
  await settle();
  expect(shown(card())).toBe("Connected to github.com as ann.");
  expect(button(card(), "Check connection").props.disabled).toBe(false);
});

it("9: an old check that fails late changes nothing", async () => {
  call(llmForm(), "onSubmit", submitEvent);
  await vi.waitFor(() => expect(asked).toHaveLength(1));
  call(llmForm(), "onSubmit", submitEvent);
  await vi.waitFor(() => expect(asked).toHaveLength(2));
  pendingAsk(0).reject(new Error("Muster is not running"));
  await settle();
  expect(shown(llmForm())).toBe("Saved. Checking the server…");
});

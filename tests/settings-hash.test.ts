import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ConnectionCard } from "@/app/settings/card";
import { OpenOnHash } from "@/app/settings/open-hash";
import { SettingsScreen } from "@/app/settings/screen";
import { Dialog } from "@/components/dialog";

// There is no DOM here, so the components are called by hand. Their state lives in slots, and an effect runs again
// only when its deps change, as in React. A render that sets state runs again, as React does.
const hooks = vi.hoisted(() => ({
  slots: [] as unknown[],
  cursor: 0,
  deps: [] as unknown[][],
  effectCursor: 0,
  pending: [] as (() => unknown)[],
  dirty: false,
  params: new URLSearchParams(),
  refStart: null as unknown,
}));
vi.mock("react", async (original) => ({
  ...(await original<typeof import("react")>()),
  useState: (init: unknown) => {
    const i = hooks.cursor++;
    if (!(i in hooks.slots)) hooks.slots[i] = init;
    const set = (v: unknown) => {
      const next = typeof v === "function" ? (v as (prev: unknown) => unknown)(hooks.slots[i]) : v;
      if (!Object.is(next, hooks.slots[i])) {
        hooks.slots[i] = next;
        hooks.dirty = true;
      }
    };
    return [hooks.slots[i], set];
  },
  useRef: (init: unknown) => {
    const i = hooks.cursor++;
    if (!(i in hooks.slots)) hooks.slots[i] = { current: init ?? hooks.refStart };
    return hooks.slots[i];
  },
  useEffect: (effect: () => unknown, deps?: unknown[]) => {
    const i = hooks.effectCursor++;
    const prev = hooks.deps[i];
    const changed = deps === undefined || prev === undefined || deps.some((d, k) => !Object.is(d, prev[k]));
    hooks.deps[i] = deps ?? [];
    if (changed) hooks.pending.push(effect);
  },
}));
vi.mock("next/navigation", () => ({ useSearchParams: () => hooks.params }));

function render<T>(component: () => T): T {
  for (;;) {
    hooks.cursor = 0;
    hooks.effectCursor = 0;
    hooks.pending = [];
    hooks.dirty = false;
    const out = component();
    for (const effect of hooks.pending) effect();
    if (!hooks.dirty) return out;
  }
}

type Rendered = { props: { children: ({ type: unknown; props: { open: boolean; onClose: () => void } } | null)[] } };

const llmCard = () =>
  ConnectionCard({
    id: "llm",
    name: "Language model",
    summary: "",
    connected: false,
    labels: { connect: "Connect", disconnect: "Disconnect", manage: "Manage" },
  });

/** The props of the dialog a card renders. Found by its type, since the name and buttons come before it. */
function dialogOf(element: unknown) {
  const dialog = (element as Rendered).props.children.find((child) => child?.type === Dialog);
  if (!dialog) throw new Error("no dialog rendered");
  return dialog.props;
}

function fakeDetails() {
  const listeners = new Map<string, () => void>();
  return {
    open: false,
    addEventListener: (type: string, listener: () => void) => listeners.set(type, listener),
    removeEventListener: (type: string) => listeners.delete(type),
    // Fires the toggle event that a browser sends after the section is opened or closed.
    toggle: () => listeners.get("toggle")?.(),
  };
}

const page = { pathname: "/settings", search: "?tab=workflow", hash: "" };
let replaced: string[] = [];

beforeEach(() => {
  hooks.slots = [];
  hooks.deps = [];
  hooks.refStart = null;
  hooks.params = new URLSearchParams("tab=workflow");
  page.hash = "";
  replaced = [];
  vi.stubGlobal("window", {
    location: page,
    history: {
      // Like the browser, the hash is dropped when the new URL has none.
      replaceState: (_state: unknown, _title: string, url: string) => {
        replaced.push(url);
        page.hash = new URL(url, "http://localhost").hash;
      },
    },
  });
  vi.stubGlobal("document", { getElementById: () => ({ scrollIntoView: () => {} }) });
});

afterEach(() => vi.unstubAllGlobals());

it("opens the LiteLLM form when its hash arrives after Settings is open, and the next press works too", () => {
  const card = llmCard;
  expect(dialogOf(render(card)).open).toBe(false);

  // Ask Shlomi's button pushes /settings#llm while this page is already showing.
  page.hash = "#llm";
  hooks.params = new URLSearchParams("tab=workflow");
  expect(dialogOf(render(card)).open).toBe(true);

  // The user closes the form: the hash goes, and the tab stays.
  dialogOf(render(card)).onClose();
  expect(dialogOf(render(card)).open).toBe(false);
  expect(replaced).toEqual(["/settings?tab=workflow"]);
  expect(page.hash).toBe("");

  // Pressing the button again is a real URL change, so the form opens again.
  page.hash = "#llm";
  hooks.params = new URLSearchParams("tab=workflow");
  expect(dialogOf(render(card)).open).toBe(true);
});

/** The ids of the panes the screen shows, found in the tree it returns. */
function shown(node: unknown): string[] {
  if (Array.isArray(node)) return node.flatMap(shown);
  if (typeof node !== "object" || node === null || !("props" in node)) return [];
  const props = (node as { props: { "data-item"?: string; hidden?: boolean; children?: unknown } }).props;
  const id = props["data-item"];
  return id ? (props.hidden ? [] : [id]) : shown(props.children);
}

it("opens the item a hash names, and keeps it open when the hash is dropped", () => {
  const items = ["jira", "llm", "google", "brain", "workflow"].map((id) => ({ id, title: id, content: null }));
  const screen = () => SettingsScreen({ title: "Settings", items });
  for (const [hash, id] of [
    ["#llm", "llm"],
    ["#google", "google"],
    ["#brain", "brain"],
    ["#historyDays", "workflow"],
  ] as const) {
    hooks.slots = [];
    hooks.deps = [];
    hooks.params = new URLSearchParams();
    page.hash = hash;
    expect(shown(render(screen))).toEqual([id]);
    // Closing the form drops the hash, which Next reports as a URL change.
    page.hash = "";
    hooks.params = new URLSearchParams();
    expect(shown(render(screen))).toEqual([id]);
  }
});

it("leaves the URL alone when a form closes that the hash did not name", () => {
  const card = llmCard;
  render(card);
  page.hash = "#llm";
  hooks.params = new URLSearchParams("tab=workflow");
  render(card);
  page.hash = "#other";
  dialogOf(render(card)).onClose();
  expect(replaced).toEqual([]);
});

it("opens the history section when its hash arrives after Settings is open, and the next press works too", () => {
  const details = fakeDetails();
  hooks.refStart = { closest: () => details };
  const part = () => OpenOnHash({ id: "historyDays", children: null });
  render(part);
  expect(details.open).toBe(false);

  page.hash = "#historyDays";
  hooks.params = new URLSearchParams("tab=workflow");
  render(part);
  expect(details.open).toBe(true);

  // The user closes the section: the hash goes, and the tab stays.
  details.open = false;
  details.toggle();
  expect(replaced).toEqual(["/settings?tab=workflow"]);
  expect(page.hash).toBe("");

  page.hash = "#historyDays";
  hooks.params = new URLSearchParams("tab=workflow");
  details.open = false;
  render(part);
  expect(details.open).toBe(true);
});

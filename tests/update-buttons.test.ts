import { isValidElement, type ReactElement } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { Button } from "@/components/ui";
import { UpdateNotice, UpdatePanel } from "@/components/update";

// There is no DOM here, so the components are called by hand. Each call keeps its state in its own slots, which the mocked hooks reuse.
const hooks = vi.hoisted(() => ({ slots: [] as unknown[], cursor: 0, effects: [] as (() => unknown)[] }));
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
  useEffect: (effect: () => unknown) => {
    hooks.effects.push(effect);
  },
}));
vi.mock("@/app/meetings/recorder", () => ({ useRecorder: () => ({ status: "idle" }) }));
const installAction = vi.hoisted(() => vi.fn(() => Promise.reject(new Error("Muster is not running"))));
const checkAction = vi.hoisted(() => vi.fn(() => Promise.resolve({ build: 37, latest: 38, failed: null })));
vi.mock("@/app/settings/actions", () => ({
  checkUpdate: checkAction,
  installUpdate: installAction,
}));

/** What Muster answers to the update check. Every other address fails, as when Muster is not running. */
const info = { build: 37, latest: 38, failed: null };
const fetched = vi.hoisted(() => vi.fn());
beforeEach(() => {
  // A test's later renders queue effects it never runs; the next test must not run them.
  hooks.effects.length = 0;
  checkAction.mockClear();
  fetched.mockReset();
  fetched.mockImplementation(async (url: string) => {
    if (url === "/api/check") return Response.json(info);
    throw new Error("Muster is not running");
  });
  vi.stubGlobal("fetch", fetched);
});
afterEach(() => vi.unstubAllGlobals());

function render<P>(component: (props: P) => unknown, props: P, slots: unknown[]): ReactElement {
  hooks.slots = slots;
  hooks.cursor = 0;
  return component(props) as ReactElement;
}

function elements(node: unknown): ReactElement<Record<string, unknown>>[] {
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

/** Renders the panel, runs its effect, and renders again once the version check has answered. */
async function openPanel(slots: unknown[]) {
  render(UpdatePanel, {}, slots);
  for (const effect of hooks.effects.splice(0)) effect();
  await new Promise((done) => setTimeout(done, 0));
  return render(UpdatePanel, {}, slots);
}

it("the update check on page load is a plain request, not a server action", async () => {
  const noticeSlots: unknown[] = [];
  const panelSlots: unknown[] = [];
  render(UpdateNotice, {}, noticeSlots);
  render(UpdatePanel, {}, panelSlots);
  const stops = hooks.effects.splice(0).map((effect) => effect() as (() => void) | undefined);
  await new Promise((done) => setTimeout(done, 0));
  for (const stop of stops) stop?.();
  // Both places ask for the check without forcing it, and no server action runs.
  expect(fetched).toHaveBeenCalledTimes(2);
  for (const [url, init] of fetched.mock.calls) {
    expect(url).toBe("/api/check");
    expect(init.method).toBe("POST");
    expect(init.body.get("what")).toBe("update");
    expect(init.body.get("force")).toBeNull();
  }
  expect(checkAction).not.toHaveBeenCalled();
});

it("the check button is usable again, with the failure, when checking rejects", async () => {
  const panelSlots: unknown[] = [];
  await openPanel(panelSlots);
  const check = () => elements(render(UpdatePanel, {}, panelSlots)).find((el) => el.type === Button)!;
  fetched.mockRejectedValueOnce(new Error("Muster is not running"));
  await (check().props.onClick as () => Promise<void>)().catch(() => {});

  const after = render(UpdatePanel, {}, panelSlots);
  expect(check().props.disabled).toBe(false);
  expect(text(check().props.children)).toBe("Check for updates");
  expect(text(after)).toContain("did not work");
  expect(fetched).toHaveBeenLastCalledWith("/api/check", expect.objectContaining({ method: "POST" }));
  expect(checkAction).not.toHaveBeenCalled();
});

it("a check that answers with an error is shown as a failure, not stored as the answer", async () => {
  const panelSlots: unknown[] = [];
  await openPanel(panelSlots);
  const check = () => elements(render(UpdatePanel, {}, panelSlots)).find((el) => el.type === Button)!;
  fetched.mockImplementationOnce(async () => new Response('{"message":"Not allowed."}', { status: 403 }));
  await (check().props.onClick as () => Promise<void>)().catch(() => {});

  const after = render(UpdatePanel, {}, panelSlots);
  expect(check().props.disabled).toBe(false);
  expect(text(after)).toContain("did not work");
  expect(text(after)).not.toContain("Not allowed.");
});

it("the update button uses a plain request and is usable again when it fails", async () => {
  const panelSlots: unknown[] = [];
  await openPanel(panelSlots);
  const offered = elements(render(UpdatePanel, {}, panelSlots)).find(
    (el) => typeof el.type === "function" && "tone" in el.props,
  )!;
  const installSlots: unknown[] = [];
  const install = () =>
    render(offered.type as (props: Record<string, unknown>) => unknown, offered.props, installSlots);
  const update = () => elements(install()).find((el) => el.type === Button)!;
  fetched.mockClear();
  await (update().props.onClick as () => Promise<void>)().catch(() => {});

  // A download in a server action would hold up every other save in the tab until it ends.
  expect(fetched).toHaveBeenCalledTimes(1);
  expect(fetched).toHaveBeenCalledWith("/api/update", { method: "POST" });
  expect(installAction).not.toHaveBeenCalled();

  const after = install();
  expect(update().props.disabled).toBe(false);
  expect(text(update().props.children)).toBe("Update");
  expect(text(after)).toContain("did not work");
});

it("the panel says so when the check on page load fails", async () => {
  fetched.mockRejectedValueOnce(new Error("Muster is not running"));
  const panel = await openPanel([]);
  expect(text(panel)).toContain("did not work");
});

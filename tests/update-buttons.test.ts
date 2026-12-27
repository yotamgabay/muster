import { isValidElement, type ReactElement } from "react";
import { expect, it, vi } from "vitest";
import { Button } from "@/components/ui";
import { UpdatePanel } from "@/components/update";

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
vi.mock("@/app/settings/actions", () => ({
  checkUpdate: (force?: unknown) =>
    force === true
      ? Promise.reject(new Error("Muster is not running"))
      : Promise.resolve({ build: 37, latest: 38, failed: null }),
  installUpdate: installAction,
}));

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

it("the check button is usable again, with the failure, when checking rejects", async () => {
  const panelSlots: unknown[] = [];
  await openPanel(panelSlots);
  const check = () => elements(render(UpdatePanel, {}, panelSlots)).find((el) => el.type === Button)!;
  await (check().props.onClick as () => Promise<void>)().catch(() => {});

  const after = render(UpdatePanel, {}, panelSlots);
  expect(check().props.disabled).toBe(false);
  expect(text(check().props.children)).toBe("Check for updates");
  expect(text(after)).toContain("did not work");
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
  const fetched = vi.fn(() => Promise.reject(new Error("Muster is not running")));
  vi.stubGlobal("fetch", fetched);
  try {
    await (update().props.onClick as () => Promise<void>)().catch(() => {});
  } finally {
    vi.unstubAllGlobals();
  }
  // A download in a server action would hold up every other save in the tab until it ends.
  expect(fetched).toHaveBeenCalledTimes(1);
  expect(fetched).toHaveBeenCalledWith("/api/update", { method: "POST" });
  expect(installAction).not.toHaveBeenCalled();

  const after = install();
  expect(update().props.disabled).toBe(false);
  expect(text(update().props.children)).toBe("Update");
  expect(text(after)).toContain("did not work");
});

import { isValidElement, type ReactElement } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

// There is no DOM here, so Listening is called by hand: its effects are collected and run here, and its state is read live.
const hooks = vi.hoisted(() => ({
  cursor: 0,
  effects: [] as (() => unknown)[],
  deps: [] as (readonly unknown[] | undefined)[],
}));
vi.mock("react", async (original) => ({
  ...(await original<typeof import("react")>()),
  useSyncExternalStore: (_subscribe: unknown, read: () => unknown) => read(),
  useEffect: (effect: () => unknown, deps?: readonly unknown[]) => {
    const i = hooks.cursor++;
    const before = hooks.deps[i];
    if (!deps || !before || deps.some((d, k) => !Object.is(d, before[k]))) {
      hooks.deps[i] = deps;
      hooks.effects.push(effect);
    }
  },
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: () => {} }) }));
// The words come from a context that a hand-called component cannot read: English, as the default, is used.
vi.mock("@/components/strings", async () => {
  const { en } = await import("@/strings/en");
  return { useStrings: () => en };
});
vi.mock("@/app/meetings/recorder", () => ({
  useRecorder: () => ({ status: "idle" }),
  MICROPHONE_DENIED: "denied",
  NO_MICROPHONE: "none",
}));

type Port = { onmessage: ((e: { data: { samples: Int16Array<ArrayBuffer> } }) => void) | null };
type Call = { url: string; method: string; ok: () => void; fail: () => void };
const KEY = "troop-listening";
const POST = "/api/listen";
const FORGET = "/api/listen?forget=1";

let Listening: typeof import("@/components/listening").Listening;
let forgetLast: typeof import("@/components/listening").forgetLast;
let calls: Call[] = [];
let nodes: { port: Port }[] = [];
let store: Record<string, string> = {};

beforeEach(async () => {
  vi.useFakeTimers();
  vi.resetModules();
  hooks.deps = [];
  calls = [];
  nodes = [];
  store = { [KEY]: "on" };
  vi.stubGlobal("localStorage", {
    getItem: (k: string) => store[k] ?? null,
    setItem: (k: string, v: string) => {
      store[k] = v;
    },
  });
  // Every request waits until the test answers it.
  vi.stubGlobal(
    "fetch",
    (input: string, init?: RequestInit) =>
      new Promise<Response>((ok, fail) =>
        calls.push({
          url: String(input),
          method: init?.method ?? "GET",
          ok: () => ok(Response.json({})),
          fail: () => fail(new Error("offline")),
        }),
      ),
  );
  vi.stubGlobal("navigator", {
    mediaDevices: { getUserMedia: async () => ({ getTracks: () => [] }) },
    getBattery: () => new Promise(() => {}),
  });
  vi.stubGlobal("window", {
    documentPictureInPicture: {
      requestWindow: async () => ({
        document: {
          head: { appendChild() {} },
          body: { nodeType: 1 },
          documentElement: { className: "", setAttribute() {} },
        },
        addEventListener() {},
        close() {},
      }),
    },
    IdleDetector: class {
      userState = "active";
      screenState = "unlocked";
      addEventListener() {}
      start() {
        return new Promise(() => {});
      }
    },
  });
  vi.stubGlobal("document", {
    querySelectorAll: () => [],
    documentElement: { className: "", getAttribute: () => null },
  });
  vi.stubGlobal(
    "AudioContext",
    class {
      audioWorklet = { addModule: async () => {} };
      createMediaStreamSource() {
        return { connect() {} };
      }
      close() {
        return Promise.resolve();
      }
    },
  );
  vi.stubGlobal(
    "AudioWorkletNode",
    class {
      port: Port = { onmessage: null };
      constructor() {
        nodes.push(this);
      }
    },
  );
  ({ Listening, forgetLast } = await import("@/components/listening"));
});
afterEach(() => {
  vi.clearAllTimers();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

/** One render of Listening, then its effects run, as React does after the page is drawn. */
function draw(): ReactElement {
  hooks.cursor = 0;
  hooks.effects = [];
  const el = Listening({ demo: false }) as ReactElement;
  for (const run of hooks.effects) run();
  return el;
}

/** The buttons drawn now. The overlay sits in a portal, so it is drawn by hand here. */
function buttons(node: unknown): ReactElement<{ onClick?: () => void; children?: unknown }>[] {
  if (Array.isArray(node)) return node.flatMap(buttons);
  if (!node || typeof node !== "object") return [];
  if ("containerInfo" in node) return buttons((node as unknown as { children: unknown }).children);
  if (!isValidElement(node)) return [];
  if (typeof node.type === "function") return buttons((node.type as (p: unknown) => unknown)(node.props));
  const own = node.type === "button" ? [node as ReactElement<{ onClick?: () => void; children?: unknown }>] : [];
  return [...own, ...buttons((node.props as { children?: unknown }).children)];
}
function press(el: ReactElement, label: string) {
  const button = buttons(el).find((b) => b.props.children === label);
  if (!button) throw new Error(`no button ${label}`);
  button.props.onClick?.();
}

async function flush() {
  for (let i = 0; i < 20; i++) await Promise.resolve();
}
const sent = (url: string, method = "POST") => calls.filter((c) => c.url === url && c.method === method);
/** The first such request. Fails the test when it was never made. */
function only(url: string, method = "POST"): Call {
  const call = sent(url, method)[0];
  if (!call) throw new Error(`no ${method} ${url}`);
  return call;
}

/** Switch on, overlay open, microphone open: the state Forget is pressed in. */
async function listen() {
  draw();
  draw();
  press(draw(), "Start listening");
  await flush();
  draw();
  await flush();
  expect(nodes).toHaveLength(1);
}
/** Two seconds of sound, the time it takes for the first piece to go out. */
function hear() {
  const node = nodes[0];
  if (!node) throw new Error("the microphone did not open");
  node.port.onmessage?.({ data: { samples: new Int16Array(1600) } });
  vi.advanceTimersByTime(2000);
  expect(sent(POST)).toHaveLength(1);
}

it("waits for a sound that is still on its way before it forgets", async () => {
  await listen();
  hear();
  const done = forgetLast();
  await flush();
  expect(sent(FORGET, "DELETE")).toHaveLength(0);
  only(POST).ok();
  await flush();
  expect(sent(FORGET, "DELETE")).toHaveLength(1);
  only(FORGET, "DELETE").ok();
  expect(await done).toBe(true);
});

it("still waits when listening is paused after the sound was sent", async () => {
  await listen();
  hear();
  press(draw(), "Pause");
  draw();
  const done = forgetLast();
  await flush();
  expect(sent(FORGET, "DELETE")).toHaveLength(0);
  only(POST).ok();
  await flush();
  expect(sent(FORGET, "DELETE")).toHaveLength(1);
  only(FORGET, "DELETE").ok();
  expect(await done).toBe(true);
});

it("still sends Forget when the sound does not arrive", async () => {
  await listen();
  hear();
  const done = forgetLast();
  await flush();
  expect(sent(FORGET, "DELETE")).toHaveLength(0);
  only(POST).fail();
  await flush();
  expect(sent(FORGET, "DELETE")).toHaveLength(1);
  only(FORGET, "DELETE").ok();
  expect(await done).toBe(true);
});

it("sends nothing while it forgets, drops what came meanwhile, then sends again", async () => {
  await listen();
  hear();
  const piece = () => nodes[0]?.port.onmessage?.({ data: { samples: new Int16Array(1600) } });
  const done = forgetLast();
  piece();
  vi.advanceTimersByTime(2000);
  expect(sent(POST)).toHaveLength(1);
  only(POST).ok();
  await flush();
  only(FORGET, "DELETE").ok();
  await done;
  vi.advanceTimersByTime(2000);
  expect(sent(POST)).toHaveLength(1);
  piece();
  vi.advanceTimersByTime(2000);
  expect(sent(POST)).toHaveLength(2);
});

it("keeps the lock when paused and resumed while the microphone is starting", async () => {
  // A stand-in for the Web Lock: one holder at a time, released when the callback's promise resolves.
  let held = false;
  let grant = (_stream: unknown) => {};
  vi.stubGlobal("navigator", {
    locks: {
      request: (_name: string, _options: unknown, callback: (lock: unknown) => unknown) => {
        if (held) return callback(null);
        held = true;
        void Promise.resolve(callback({})).then(() => {
          held = false;
        });
      },
    },
    mediaDevices: { getUserMedia: () => new Promise<unknown>((ok) => (grant = ok)) },
    getBattery: () => new Promise(() => {}),
  });
  draw();
  draw();
  press(draw(), "Start listening");
  await flush();
  draw();
  // The lock is won and the browser is now asking for the microphone.
  await flush();
  expect(held).toBe(true);
  press(draw(), "Pause");
  draw();
  press(draw(), "Resume");
  draw();
  grant({ getTracks: () => [] });
  await flush();
  expect(nodes).toHaveLength(1);
  expect(held).toBe(true);
});

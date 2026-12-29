import { isValidElement, type ReactElement } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { Bar } from "@/app/meetings/bar";
import { Button, Chip, Note } from "@/components/ui";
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
// The words come from a context, which these hand-called components have no React render to read: English is the default anyway.
vi.mock("@/components/strings", async () => {
  const { en } = await import("@/strings/en");
  return { useStrings: () => en };
});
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
  if (typeof node === "string" || typeof node === "number") return String(node);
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

  // A download in a server action would hold up every other save in the tab until it ends. The start is followed by
  // one look at Troop's status, which also fails here.
  expect(fetched.mock.calls.map((call) => call[0])).toEqual(["/api/update", "/api/update"]);
  expect(fetched).toHaveBeenNthCalledWith(1, "/api/update", { method: "POST" });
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

/** Answers Troop's update address: the check, a start that stays pending by default, or the status it holds. */
function serveUpdate(status: unknown, start: () => Promise<Response> = () => new Promise<Response>(() => {})) {
  fetched.mockImplementation(async (url: string, init?: RequestInit) => {
    if (url === "/api/check") return Response.json(info);
    if (url === "/api/update" && init?.method === "POST") return start();
    if (url === "/api/update") return Response.json(status);
    throw new Error("Muster is not running");
  });
}

/** Lets the answers of the fake Troop reach the components. */
const settle = () => new Promise((done) => setTimeout(done, 10));

/** Stops the timers a rendered update started, as unmounting does. */
function stopTimers(slots: unknown[]) {
  for (const slot of slots) {
    const current = (slot as { current?: { stop?: () => void } } | undefined)?.current;
    current?.stop?.();
  }
}

/** The update notice in the panel, as a render function with its own slots. */
async function openInstall(slots: unknown[], installSlots: unknown[]) {
  const panel = await openPanel(slots);
  const offered = elements(panel).find((el) => typeof el.type === "function" && "tone" in el.props)!;
  const install = () =>
    render(offered.type as (props: Record<string, unknown>) => unknown, offered.props, installSlots);
  return install;
}

it("shows the step with its bar while an update runs, and follows one that is already running on mount", async () => {
  serveUpdate({ running: true, build: 38, progress: { step: "download", received: 42_000_000, total: 203_000_000 } });
  const slots: unknown[] = [];
  const installSlots: unknown[] = [];
  const install = await openInstall(slots, installSlots);
  install();
  const mounted = hooks.effects.splice(0).map((effect) => effect() as (() => void) | undefined);
  vi.useFakeTimers();
  try {
    await vi.advanceTimersByTimeAsync(1000);
    const shown = install();
    const bar = elements(shown).find((el) => el.type === Bar)!;
    expect(bar.props).toMatchObject({ label: "Downloading 21% · 42 of 203 MB" });
    expect(text(shown)).toContain("Downloading 21% · 42 of 203 MB");
    expect(text(shown)).not.toContain("Failed");
    const quiet = elements(shown).find((el) => el.props["aria-live"] === "off")!;
    expect(quiet).toBeDefined();
    expect(elements(quiet)).toContainEqual(expect.objectContaining({ type: Bar }));
    expect(text(quiet)).toContain("Downloading 21% · 42 of 203 MB");
  } finally {
    for (const stop of mounted) stop?.();
    stopTimers(installSlots);
    vi.useRealTimers();
  }
});

it("a failed update says the step, why and what to do, with Copy details and Try again", async () => {
  const failure = {
    step: "unpack",
    reason: "The disk is full.",
    advice: "Free some disk space, then try again.",
    details: "step unpack\nbuild 38",
  };
  serveUpdate({ running: false, failure });
  const installSlots: unknown[] = [];
  const install = await openInstall([], installSlots);
  install();
  const mounted = hooks.effects.splice(0).map((effect) => effect() as (() => void) | undefined);
  await settle();
  try {
    const shown = install();
    expect(elements(shown).some((el) => el.props["aria-live"] === "off")).toBe(false);
    expect(text(shown)).toContain("Failed while unpacking");
    expect(text(shown)).toContain("The disk is full.");
    expect(text(shown)).toContain("Free some disk space, then try again.");
    const find = (label: string) =>
      elements(shown).find((el) => el.type === Button && text(el.props.children) === label)!;
    expect(find("Try again").props.disabled).toBe(false);
    // No clipboard in this test: the details are then shown as text the lead can select.
    await (find("Copy details").props.onClick as () => Promise<void>)();
    await settle();
    expect(text(install())).toContain("step unpack");
  } finally {
    for (const stop of mounted) stop?.();
    stopTimers(installSlots);
  }
});

it("the panel gives the launcher's reason behind a failed tag when the new version did not start", async () => {
  fetched.mockImplementationOnce(async () =>
    Response.json({ ...info, failed: 38, why: "It stopped right away (code 3)." }),
  );
  const panel = await openPanel([]);
  const note = elements(panel).find((el) => el.type === Note)!;
  expect(note.props.label).toBe("Version 38 failed");
  expect(text(note.props.children)).toBe("It stopped right away (code 3).");
  // The reason sits behind the mark, not in a paragraph.
  for (const p of elements(panel).filter((el) => el.type === "p")) {
    expect(text(p)).not.toContain("It stopped right away");
  }
  expect(text(panel)).not.toContain("did not start");
  expect(text(panel)).not.toContain("you are still on");
});

it("a failed version without a reason shows a plain failed tag", async () => {
  fetched.mockImplementationOnce(async () => Response.json({ ...info, failed: 38 }));
  const panel = await openPanel([]);
  const chip = elements(panel).find((el) => el.type === Chip && text(el.props.children) === "Version 38 failed")!;
  expect(chip).toBeDefined();
  expect(elements(panel).some((el) => el.type === Note)).toBe(false);
  expect(text(panel)).not.toContain("did not start");
  expect(text(panel)).not.toContain("you are still on");
});

it("shows a Latest tag when the current version is the newest, and no failed tag", async () => {
  fetched.mockImplementationOnce(async () => Response.json({ build: 37, latest: 37, failed: null }));
  const panel = await openPanel([]);
  const chip = elements(panel).find((el) => el.type === Chip && text(el.props.children) === "Latest");
  expect(chip).toBeDefined();
  expect(elements(panel).some((el) => el.type === Note)).toBe(false);
  expect(text(panel)).not.toContain("You have the latest version");
});

it("shows no Latest tag on an error, or when a newer version is out", async () => {
  fetched.mockImplementationOnce(async () =>
    Response.json({ build: 37, latest: null, failed: null, error: "Could not check for updates." }),
  );
  const errored = await openPanel([]);
  expect(elements(errored).some((el) => el.type === Chip && text(el.props.children) === "Latest")).toBe(false);

  const newer = await openPanel([]);
  expect(elements(newer).some((el) => el.type === Chip && text(el.props.children) === "Latest")).toBe(false);
});

it("shows no failed tag when the failed version is the current one", async () => {
  fetched.mockImplementationOnce(async () => Response.json({ ...info, failed: 37 }));
  const panel = await openPanel([]);
  expect(elements(panel).some((el) => el.type === Note)).toBe(false);
  expect(
    elements(panel).some((el) => el.type === Chip && text(el.props.children).startsWith("Version 37 failed")),
  ).toBe(false);
});

it("the top bar does not keep an old failure on load, and its failure note has a Close button", async () => {
  const failure = {
    step: "download",
    reason: "The download was cut short.",
    advice: "",
    details: "step download\nbuild 38",
  };
  serveUpdate({ running: false, failure }, async () =>
    Response.json({ ok: false, message: "The download was cut short.", failure }),
  );
  const noticeSlots: unknown[] = [];
  render(UpdateNotice, {}, noticeSlots);
  const noticeStops = hooks.effects.splice(0).map((effect) => effect() as (() => void) | undefined);
  await settle();
  const offered = elements(render(UpdateNotice, {}, noticeSlots)).find(
    (el) => typeof el.type === "function" && "tone" in el.props,
  )!;
  const installSlots: unknown[] = [];
  const install = () =>
    render(offered.type as (props: Record<string, unknown>) => unknown, offered.props, installSlots);
  install();
  // The top bar's own effect follows the update: it is the one queued by the render above.
  const mounted = hooks.effects.splice(0).map((effect) => effect() as (() => void) | undefined);
  try {
    await settle();
    // The failure stored by the last try is not shown on every page.
    expect(text(install())).not.toContain("Failed while");

    // A try that fails shows its note, which can be closed.
    const update = () => elements(install()).find((el) => el.type === Button)!;
    (update().props.onClick as () => void)();
    await settle();
    expect(text(install())).toContain("Failed while downloading");
    const close = elements(install()).find((el) => "onClose" in el.props)!;
    (close.props.onClose as () => void)();
    expect(text(install())).not.toContain("Failed while");
  } finally {
    for (const stop of [...noticeStops, ...mounted]) stop?.();
    stopTimers(installSlots);
  }
});

it("a status asked before the update failed does not hide the failure", async () => {
  const failure = {
    step: "download",
    reason: "The download was cut short.",
    advice: "",
    details: "step download\nbuild 38",
  };
  let answerStart: (res: Response) => void = () => {};
  let answerStatus: (res: Response) => void = () => {};
  fetched.mockImplementation(async (url: string, init?: RequestInit) => {
    if (url === "/api/check") return Response.json(info);
    if (url === "/api/update" && init?.method === "POST") return new Promise<Response>((done) => (answerStart = done));
    if (url === "/api/update") return new Promise<Response>((done) => (answerStatus = done));
    throw new Error("Muster is not running");
  });
  const installSlots: unknown[] = [];
  const install = await openInstall([], installSlots);
  const update = () => elements(install()).find((el) => el.type === Button)!;
  vi.useFakeTimers();
  try {
    void (update().props.onClick as () => Promise<void>)();
    // The second look at Troop's status goes out while the start is still pending.
    await vi.advanceTimersByTimeAsync(1000);
    answerStart(Response.json({ ok: false, message: failure.reason, failure }));
    await vi.advanceTimersByTimeAsync(10);
    // The status asked before the failure answers last, and says the update is running.
    answerStatus(
      Response.json({
        running: true,
        build: 38,
        progress: { step: "download", received: 42_000_000, total: 203_000_000 },
      }),
    );
    await vi.advanceTimersByTimeAsync(10);
    expect(text(install())).toContain("Failed while downloading");
  } finally {
    stopTimers(installSlots);
    vi.useRealTimers();
  }
});

it("the top bar announces a failed or late update, and not its progress", async () => {
  const failure = {
    step: "download",
    reason: "The download was cut short.",
    advice: "",
    details: "step download\nbuild 38",
  };
  let answerStart: (res: Response) => void = () => {};
  let status: unknown = { running: false };
  fetched.mockImplementation(async (url: string, init?: RequestInit) => {
    if (url === "/api/check") return Response.json(info);
    if (url === "/api/update" && init?.method === "POST") return new Promise<Response>((done) => (answerStart = done));
    if (url === "/api/update") return Response.json(status);
    throw new Error("Muster is not running");
  });
  const noticeSlots: unknown[] = [];
  const topSlots: unknown[] = [];
  const noticeStops = mount(UpdateNotice, {}, noticeSlots);
  await settle();
  const top = elements(draw(UpdateNotice, {}, noticeSlots)).find(isInstall)!;
  const TopInstall = top.type as (props: Record<string, unknown>) => unknown;
  const topStops = mount(TopInstall, top.props, topSlots);
  const topBar = () => draw(TopInstall, top.props, topSlots);
  const button = (tree: ReactElement) => elements(tree).find((el) => el.type === Button)!;
  const polite = (tree: ReactElement) => elements(tree).find((el) => el.props["aria-live"] === "polite");
  await settle();

  vi.useFakeTimers();
  try {
    // The start is still pending: the progress is drawn, but the polite region holds none of it.
    void (button(topBar()).props.onClick as () => Promise<void>)();
    await vi.advanceTimersByTimeAsync(1000);
    const working = topBar();
    expect(elements(working).find((el) => el.type === Bar)).toBeDefined();
    expect(polite(working)).toBeDefined();
    expect(text(polite(working))).toBe("");
    expect(elements(polite(working)!).some((el) => el.type === Bar || el.type === Button)).toBe(false);

    // The start answers with a failure, which is announced.
    answerStart(Response.json({ ok: false, message: failure.reason, failure }));
    await vi.advanceTimersByTimeAsync(10);
    expect(text(polite(topBar()))).toContain("Failed while downloading");

    // Troop runs the new version, which never answers: the late note is announced, and the restarting bar is not.
    status = { running: true, build: 38, progress: { step: "restart" } };
    void (button(topBar()).props.onClick as () => Promise<void>)();
    await vi.advanceTimersByTimeAsync(1000);
    expect(text(polite(topBar()))).not.toContain("Restarting");
    await vi.advanceTimersByTimeAsync(3 * 60_000 + 1000);
    expect(text(polite(topBar()))).toContain("Troop is taking long to start.");
  } finally {
    for (const stop of [...noticeStops, ...topStops]) stop?.();
    stopTimers(topSlots);
    vi.useRealTimers();
  }
});

it("the panel's polite region holds the install, so the failures inside it are still announced", async () => {
  const panel = await openPanel([]);
  const polite = elements(panel).find((el) => el.props["aria-live"] === "polite")!;
  expect(polite).toBeDefined();
  expect(elements(polite)).toContainEqual(
    expect.objectContaining({ type: expect.any(Function), props: expect.objectContaining({ tone: "text-dim" }) }),
  );
});

it("keeps the progress quiet in the restarting phase too, showing Restarting", async () => {
  serveUpdate({ running: true, build: 38, progress: { step: "restart" } });
  const slots: unknown[] = [];
  const installSlots: unknown[] = [];
  const install = await openInstall(slots, installSlots);
  install();
  const mounted = hooks.effects.splice(0).map((effect) => effect() as (() => void) | undefined);
  vi.useFakeTimers();
  try {
    await vi.advanceTimersByTimeAsync(1000);
    const shown = install();
    const quiet = elements(shown).find((el) => el.props["aria-live"] === "off")!;
    expect(quiet).toBeDefined();
    expect(text(quiet)).toContain("Restarting");
  } finally {
    for (const stop of mounted) stop?.();
    stopTimers(installSlots);
    vi.useRealTimers();
  }
});

/** Settings with a check that fails as `check` says, while Troop still holds `status`. Returns the panel's Install. */
async function openFailedCheck(check: () => Promise<Response>, status: unknown) {
  fetched.mockImplementation(async (url: string) => {
    if (url === "/api/check") return check();
    if (url === "/api/update") return Response.json(status);
    throw new Error("Muster is not running");
  });
  const installSlots: unknown[] = [];
  const panel = await openPanel([]);
  const offered = elements(panel).find((el) => typeof el.type === "function" && "tone" in el.props)!;
  const install = () =>
    render(offered.type as (props: Record<string, unknown>) => unknown, offered.props, installSlots);
  return { install, installSlots, panel };
}

/** Follows the running download in Settings, while the check fails as `check` says. */
async function expectFollowsDownload(check: () => Promise<Response>) {
  const { install, installSlots } = await openFailedCheck(check, {
    running: true,
    build: 38,
    progress: { step: "download", received: 42_000_000, total: 203_000_000 },
  });
  install();
  const mounted = hooks.effects.splice(0).map((effect) => effect() as (() => void) | undefined);
  vi.useFakeTimers();
  try {
    await vi.advanceTimersByTimeAsync(1000);
    const shown = install();
    const bar = elements(shown).find((el) => el.type === Bar)!;
    expect(bar.props).toMatchObject({ label: "Downloading 21% · 42 of 203 MB" });
  } finally {
    for (const stop of mounted) stop?.();
    stopTimers(installSlots);
    vi.useRealTimers();
  }
}

it("Settings follows a running update when the check answered with an error", () =>
  expectFollowsDownload(async () =>
    Response.json({ build: 37, latest: null, failed: null, error: "Could not check for updates." }),
  ));

it("Settings follows a running update when the check request failed", () =>
  expectFollowsDownload(async () => {
    throw new Error("Muster is not running");
  }));

it("Settings shows no Update button after a failed check when no update runs", async () => {
  const { install } = await openFailedCheck(
    async () => Response.json({ build: 37, latest: null, failed: null, error: "Could not check for updates." }),
    { running: false },
  );
  expect(elements(install()).find((el) => el.type === Button)).toBeUndefined();
});

it("after a failed check request, Settings announces a failed or late update, and not its progress", async () => {
  const status = { running: true, build: 38, progress: { step: "download", received: 42_000_000, total: 203_000_000 } };
  const { install, installSlots, panel } = await openFailedCheck(async () => {
    throw new Error("Muster is not running");
  }, status);
  const polite = elements(panel).find((el) => el.props["aria-live"] === "polite")!;
  expect(polite).toBeDefined();
  expect(elements(polite)).toContainEqual(
    expect.objectContaining({ type: expect.any(Function), props: expect.objectContaining({ tone: "text-dim" }) }),
  );

  install();
  const mounted = hooks.effects.splice(0).map((effect) => effect() as (() => void) | undefined);
  vi.useFakeTimers();
  try {
    // While it runs, the bar and its label are inside the quiet element.
    await vi.advanceTimersByTimeAsync(1000);
    const quiet = elements(install()).find((el) => el.props["aria-live"] === "off")!;
    expect(elements(quiet)).toContainEqual(expect.objectContaining({ type: Bar }));
    expect(text(quiet)).toContain("Downloading 21% · 42 of 203 MB");

    // The download fails: the failure is drawn with no quiet element around it.
    Object.assign(status, {
      running: false,
      failure: { step: "download", reason: "The download was cut short.", advice: "", details: "step download" },
    });
    await vi.advanceTimersByTimeAsync(1000);
    const failed = install();
    expect(text(failed)).toContain("Failed while downloading");
    expect(elements(failed).some((el) => el.props["aria-live"] === "off")).toBe(false);
  } finally {
    for (const stop of mounted) stop?.();
    stopTimers(installSlots);
    vi.useRealTimers();
  }

  // The new version never answers: the late note is drawn with no quiet element around it.
  const late = await openFailedCheck(
    async () => {
      throw new Error("Muster is not running");
    },
    { running: true, build: 38, progress: { step: "restart" } },
  );
  late.install();
  const lateMounted = hooks.effects.splice(0).map((effect) => effect() as (() => void) | undefined);
  vi.useFakeTimers();
  try {
    await vi.advanceTimersByTimeAsync(1000);
    await vi.advanceTimersByTimeAsync(3 * 60_000 + 1000);
    const shown = late.install();
    expect(text(shown)).toContain("Troop is taking long to start.");
    expect(elements(shown).some((el) => el.props["aria-live"] === "off")).toBe(false);
  } finally {
    for (const stop of lateMounted) stop?.();
    stopTimers(late.installSlots);
    vi.useRealTimers();
  }
});

it("unmounting before the first status answers starts no timer", async () => {
  let answerStatus: (res: Response) => void = () => {};
  fetched.mockImplementation(async (url: string) => {
    if (url === "/api/check") return Response.json(info);
    if (url === "/api/update") return new Promise<Response>((done) => (answerStatus = done));
    throw new Error("Muster is not running");
  });
  const installSlots: unknown[] = [];
  const install = await openInstall([], installSlots);
  install();
  const mounted = hooks.effects.splice(0).map((effect) => effect() as (() => void) | undefined);
  vi.useFakeTimers();
  try {
    for (const stop of mounted) stop?.();
    answerStatus(
      Response.json({
        running: true,
        build: 38,
        progress: { step: "download", received: 42_000_000, total: 203_000_000 },
      }),
    );
    await vi.advanceTimersByTimeAsync(10);
    expect(vi.getTimerCount()).toBe(0);
  } finally {
    stopTimers(installSlots);
    vi.useRealTimers();
  }
});

/** Mounts a component as React does: its effects run, and their cleanups are returned to unmount it. */
function mount<P>(component: (props: P) => unknown, props: P, slots: unknown[]) {
  render(component, props, slots);
  return hooks.effects.splice(0).map((effect) => effect() as (() => void) | undefined);
}

/** Draws a component again with its slots, as React does after a state change. Its effects are not run. */
function draw<P>(component: (props: P) => unknown, props: P, slots: unknown[]): ReactElement {
  const out = render(component, props, slots);
  hooks.effects.length = 0;
  return out;
}

const isInstall = (el: ReactElement<Record<string, unknown>>) => typeof el.type === "function" && "tone" in el.props;

it("the top bar follows an update started in Settings, and reloads when the new version answers", async () => {
  let status: unknown = { running: false };
  fetched.mockImplementation(async (url: string, init?: RequestInit) => {
    if (url === "/api/check") return Response.json(info);
    if (url === "/api/update" && init?.method === "POST") return new Promise<Response>(() => {});
    if (url === "/api/update") return Response.json(status);
    if (url === "/api/version") return Response.json({ build: 38, failed: null });
    throw new Error("Muster is not running");
  });
  const reload = vi.fn();
  vi.stubGlobal("location", { reload });

  const noticeSlots: unknown[] = [];
  const topSlots: unknown[] = [];
  const panelSlots: unknown[] = [];
  const settingsSlots: unknown[] = [];
  const noticeStops = mount(UpdateNotice, {}, noticeSlots);
  const panelStops = mount(UpdatePanel, {}, panelSlots);
  await settle();
  const top = elements(draw(UpdateNotice, {}, noticeSlots)).find(isInstall)!;
  const topStops = mount(top.type as (props: Record<string, unknown>) => unknown, top.props, topSlots);
  const topBar = () => draw(top.type as (props: Record<string, unknown>) => unknown, top.props, topSlots);
  const offered = elements(draw(UpdatePanel, {}, panelSlots)).find(isInstall)!;
  const Settings = offered.type as (props: Record<string, unknown>) => unknown;
  const settingsStops = mount(Settings, offered.props, settingsSlots);
  const settings = () => draw(Settings, offered.props, settingsSlots);
  const button = (tree: ReactElement) => elements(tree).find((el) => el.type === Button)!;
  await settle();
  expect(text(button(topBar()).props.children)).toBe("Update");

  vi.useFakeTimers();
  try {
    void (button(settings()).props.onClick as () => Promise<void>)();
    // Troop now runs the download, and the user leaves Settings.
    status = { running: true, build: 38, progress: { step: "download", received: 42_000_000, total: 203_000_000 } };
    for (const stop of settingsStops) stop?.();
    await vi.advanceTimersByTimeAsync(1000);
    const shown = topBar();
    expect(text(button(shown).props.children)).toBe("Updating…");
    expect(elements(shown).find((el) => el.type === Bar)!.props).toMatchObject({
      label: "Downloading 21% · 42 of 203 MB",
    });

    // The download ends and the new version starts; the top bar asks for the build it waits for.
    status = { running: true, build: 38, progress: { step: "restart" } };
    await vi.advanceTimersByTimeAsync(1000);
    await vi.advanceTimersByTimeAsync(1000);
    await vi.advanceTimersByTimeAsync(10);
    expect(reload).toHaveBeenCalled();
  } finally {
    for (const stop of [...noticeStops, ...panelStops, ...topStops, ...settingsStops]) stop?.();
    stopTimers(topSlots);
    stopTimers(settingsSlots);
    vi.useRealTimers();
  }
});

it("a top bar that offers no update still follows an update started in Settings", async () => {
  let status: unknown = { running: false };
  let checks = 0;
  fetched.mockImplementation(async (url: string, init?: RequestInit) => {
    // The top bar's check is asked first and finds no newer build; Settings' check finds 38.
    if (url === "/api/check") return Response.json(checks++ === 0 ? { build: 37, latest: 37, failed: null } : info);
    if (url === "/api/update" && init?.method === "POST") return new Promise<Response>(() => {});
    if (url === "/api/update") return Response.json(status);
    throw new Error("Muster is not running");
  });

  const noticeSlots: unknown[] = [];
  const topSlots: unknown[] = [];
  const panelSlots: unknown[] = [];
  const settingsSlots: unknown[] = [];
  const noticeStops = mount(UpdateNotice, {}, noticeSlots);
  const panelStops = mount(UpdatePanel, {}, panelSlots);
  await settle();
  // The top bar's Install is mounted before the start, and draws nothing while no update is offered or running.
  const top = elements(draw(UpdateNotice, {}, noticeSlots)).find(isInstall)!;
  const TopInstall = top.type as (props: Record<string, unknown>) => unknown;
  const topStops = mount(TopInstall, top.props, topSlots);
  await settle();
  expect(draw(TopInstall, top.props, topSlots)).toBeNull();
  const offered = elements(draw(UpdatePanel, {}, panelSlots)).find(isInstall)!;
  const Settings = offered.type as (props: Record<string, unknown>) => unknown;
  const settingsStops = mount(Settings, offered.props, settingsSlots);
  const settings = () => draw(Settings, offered.props, settingsSlots);
  await settle();

  vi.useFakeTimers();
  try {
    void (elements(settings()).find((el) => el.type === Button)!.props.onClick as () => Promise<void>)();
    status = { running: true, build: 38, progress: { step: "download", received: 42_000_000, total: 203_000_000 } };
    // The top bar's Install hears the start, and follows the update.
    await vi.advanceTimersByTimeAsync(1000);
    const shown = draw(TopInstall, top.props, topSlots);
    expect(text(elements(shown).find((el) => el.type === Button)!.props.children)).toBe("Updating…");
    expect(elements(shown).find((el) => el.type === Bar)!.props).toMatchObject({
      label: "Downloading 21% · 42 of 203 MB",
    });
  } finally {
    for (const stop of [...noticeStops, ...panelStops, ...topStops, ...settingsStops]) stop?.();
    stopTimers(topSlots);
    stopTimers(settingsSlots);
    vi.useRealTimers();
  }
});

/** The top bar with a check that fails as `check` says, while Troop still holds a running download. */
async function expectTopBarFollowsWhenCheckFails(check: () => Promise<Response>) {
  fetched.mockImplementation(async (url: string) => {
    if (url === "/api/check") return check();
    if (url === "/api/update")
      return Response.json({
        running: true,
        build: 38,
        progress: { step: "download", received: 42_000_000, total: 203_000_000 },
      });
    throw new Error("Muster is not running");
  });
  const noticeSlots: unknown[] = [];
  const topSlots: unknown[] = [];
  const noticeStops = mount(UpdateNotice, {}, noticeSlots);
  await settle();
  const top = elements(draw(UpdateNotice, {}, noticeSlots)).find(isInstall)!;
  const TopInstall = top.type as (props: Record<string, unknown>) => unknown;
  const topStops = mount(TopInstall, top.props, topSlots);
  vi.useFakeTimers();
  try {
    await vi.advanceTimersByTimeAsync(1000);
    const shown = draw(TopInstall, top.props, topSlots);
    expect(text(elements(shown).find((el) => el.type === Button)!.props.children)).toBe("Updating…");
    expect(elements(shown).find((el) => el.type === Bar)!.props).toMatchObject({
      label: "Downloading 21% · 42 of 203 MB",
    });
  } finally {
    for (const stop of [...noticeStops, ...topStops]) stop?.();
    stopTimers(topSlots);
    vi.useRealTimers();
  }
}

it("the top bar shows a running update after a reload when the check rejects", () =>
  expectTopBarFollowsWhenCheckFails(async () => {
    throw new Error("Muster is not running");
  }));

it("the top bar shows a running update after a reload when the check answers with an error", () =>
  expectTopBarFollowsWhenCheckFails(async () =>
    Response.json({ build: 37, latest: null, failed: null, error: "Could not check for updates." }),
  ));

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MICROPHONE_DENIED, NO_MICROPHONE, pause, record, stop, useRecorder } from "@/app/meetings/recorder";

// Outside a page, the recorder's state is simply read.
vi.mock("react", () => ({ useSyncExternalStore: (_listen: unknown, read: () => unknown) => read() }));

const actions = vi.hoisted(() => ({
  startRecording: vi.fn(),
  startTranscript: vi.fn(),
}));
vi.mock("@/app/meetings/actions", () => actions);

// Stand-ins for the browser pieces a recording touches, so the test can drive the worklet by hand.
let worklet: FakeWorkletNode | undefined;
// What the worklet answers when it is asked to hand over its part-filled block.
let lastBlock = new Int16Array(128);

class FakeWorkletNode {
  port = { onmessage: null as ((e: { data: unknown }) => void) | null, postMessage: vi.fn() };
  constructor() {
    worklet = this;
    this.port.postMessage.mockImplementation(() => {
      queueMicrotask(() => this.port.onmessage?.({ data: { samples: lastBlock, peak: 0, last: true } }));
    });
  }
}

// What the recorder asked the audio context for.
let contextOptions: unknown;
class FakeAudioContext {
  constructor(options?: unknown) {
    contextOptions = options;
  }
  audioWorklet = { addModule: vi.fn(async () => {}) };
  suspend = vi.fn(async () => {});
  resume = vi.fn(async () => {});
  close = vi.fn(async () => {});
  createMediaStreamSource = () => ({ connect: () => {} });
}

class FakeWorkletProcessor {
  port = { onmessage: null as ((e: { data: unknown }) => void) | null, postMessage: vi.fn() };
  process(_inputs: Float32Array[][]): boolean {
    return true;
  }
}

const track = { stop: vi.fn(), addEventListener: vi.fn() };
const stream = { getTracks: () => [track], getAudioTracks: () => [track] };
const fetchMock = vi.fn(async (_url: string, _init?: RequestInit) => new Response(null, { status: 204 }));

describe("recorder", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.clearAllMocks();
    lastBlock = new Int16Array(128);
    actions.startRecording.mockResolvedValue({ ok: true, id: 1 });
    actions.startTranscript.mockResolvedValue(undefined);
    vi.stubGlobal("navigator", { mediaDevices: { getUserMedia: vi.fn(async () => stream) } });
    vi.stubGlobal("AudioContext", FakeAudioContext);
    vi.stubGlobal("AudioWorkletNode", FakeWorkletNode);
    vi.stubGlobal("document", { hidden: false, addEventListener: vi.fn(), removeEventListener: vi.fn() });
    vi.stubGlobal("addEventListener", vi.fn());
    vi.stubGlobal("removeEventListener", vi.fn());
    vi.stubGlobal("fetch", fetchMock);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("keeps sending after a pause with nothing queued, and finishes the stop", async () => {
    await record({ title: "Sprint review", day: "2026-12-27", kind: "sprint" }, 3);

    await pause(true);
    await vi.advanceTimersByTimeAsync(2000); // the timer runs on an empty queue
    await pause(false);

    worklet?.port.onmessage?.({ data: { samples: new Int16Array(4000), peak: 0.5 } });
    await vi.advanceTimersByTimeAsync(2000);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledWith("/api/sound/1?at=0", expect.objectContaining({ method: "POST" }));

    let stopped = false;
    const stopping = stop().then(() => {
      stopped = true;
    });
    await vi.advanceTimersByTimeAsync(5000);
    expect(stopped).toBe(true);
    expect(actions.startTranscript).toHaveBeenCalledWith(1, 3);
    await stopping;
  });

  it("sends the part-filled block the worklet hands over when stopped while paused", async () => {
    await record({ title: "Sprint review", day: "2026-12-27", kind: "sprint" }, 3);
    worklet?.port.onmessage?.({ data: { samples: new Int16Array(4000), peak: 0.5 } });
    await pause(true);

    const stopping = stop();
    await vi.advanceTimersByTimeAsync(1000);
    await stopping;

    const sent = fetchMock.mock.calls.reduce((total, [, init]) => total + ((init as RequestInit).body as Blob).size, 0);
    expect(sent).toBe(8256);
  });

  it("does not send an empty block when the worklet hands over nothing", async () => {
    lastBlock = new Int16Array(0);
    await record({ title: "Sprint review", day: "2026-12-27", kind: "sprint" }, 3);
    worklet?.port.onmessage?.({ data: { samples: new Int16Array(4000), peak: 0.5 } });
    await vi.advanceTimersByTimeAsync(2000); // the full block is sent, so an empty one would go by itself
    await pause(true);

    const stopping = stop();
    await vi.advanceTimersByTimeAsync(1000);
    await stopping;

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(actions.startTranscript).toHaveBeenCalledWith(1, 3);
  });

  it("says how to allow the microphone when the browser refuses it", async () => {
    const refusal = new Error("Permission denied");
    refusal.name = "NotAllowedError";
    vi.mocked(navigator.mediaDevices.getUserMedia).mockRejectedValueOnce(refusal);

    const result = await record({ title: "Sprint review", day: "2026-12-27", kind: "sprint" }, 3);

    expect(result).toBe(MICROPHONE_DENIED);
    expect(MICROPHONE_DENIED).not.toContain("address bar");
    expect(MICROPHONE_DENIED).toContain("privacy settings");
    expect(MICROPHONE_DENIED).toContain("http://127.0.0.1:4747");
  });

  it("says no microphone was found when the browser has none", async () => {
    const missing = new Error("Requested device not found");
    missing.name = "NotFoundError";
    vi.mocked(navigator.mediaDevices.getUserMedia).mockRejectedValueOnce(missing);

    const result = await record({ title: "Sprint review", day: "2026-12-27", kind: "sprint" }, 3);

    expect(result).toBe(NO_MICROPHONE);
  });

  /** A battery the browser reports as not charging. A test plugs it in with a chargingchange event. */
  function onBattery() {
    const battery = Object.assign(new EventTarget(), { charging: false });
    vi.stubGlobal("navigator", {
      mediaDevices: { getUserMedia: vi.fn(async () => stream) },
      getBattery: vi.fn(async () => battery),
    });
    return battery;
  }
  const pushSound = (samples: number) =>
    worklet?.port.onmessage?.({ data: { samples: new Int16Array(samples), peak: 0 } });

  it("on battery, sends every five seconds with ?quiet=1, the last one at the end too", async () => {
    onBattery();
    await record({ title: "Sprint review", day: "2026-12-27", kind: "sprint" }, 3);

    pushSound(4000);
    await vi.advanceTimersByTimeAsync(4000);
    expect(fetchMock).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1000);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenLastCalledWith("/api/sound/1?at=0&quiet=1", expect.anything());

    pushSound(4000);
    const stopping = stop();
    await vi.advanceTimersByTimeAsync(5000);
    await stopping;

    expect(fetchMock).toHaveBeenLastCalledWith("/api/sound/1?at=8000&quiet=1", expect.anything());
    expect(actions.startTranscript).toHaveBeenCalledWith(1, 3);
  });

  it("plugging the charger in brings back one-second sends without the flag", async () => {
    const battery = onBattery();
    await record({ title: "Sprint review", day: "2026-12-27", kind: "sprint" }, 3);

    battery.charging = true;
    battery.dispatchEvent(new Event("chargingchange"));
    pushSound(4000);
    await vi.advanceTimersByTimeAsync(2000);
    expect(fetchMock).toHaveBeenLastCalledWith("/api/sound/1?at=0", expect.anything());

    const stopping = stop();
    await vi.advanceTimersByTimeAsync(1000);
    await stopping;
  });

  it("without getBattery, asks Troop for the power and goes quiet when it is on battery", async () => {
    // Words come back with the answer that says "on battery": they must not be shown.
    fetchMock.mockResolvedValueOnce({
      ok: true,
      status: 200,
      headers: new Headers({ "x-on-battery": "1" }),
      json: async () => ({ words: ["hello"] }),
    } as unknown as Response);
    fetchMock.mockResolvedValueOnce(new Response(null, { status: 204 }));
    await record({ title: "Sprint review", day: "2026-12-27", kind: "sprint" }, 3);

    pushSound(4000);
    await vi.advanceTimersByTimeAsync(2000);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenLastCalledWith(
      "/api/sound/1?at=0",
      expect.objectContaining({ headers: { "x-ask-power": "1" } }),
    );
    expect(useRecorder().words).toBeNull();

    pushSound(4000);
    await vi.advanceTimersByTimeAsync(2000);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(3000);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock).toHaveBeenLastCalledWith("/api/sound/1?at=8000&quiet=1", expect.anything());

    // The answer without the header says the computer is on mains again: two-second sends are back.
    pushSound(4000);
    await vi.advanceTimersByTimeAsync(2000);
    expect(fetchMock).toHaveBeenLastCalledWith(
      "/api/sound/1?at=16000",
      expect.objectContaining({ headers: { "x-ask-power": "1" } }),
    );

    const stopping = stop();
    await vi.advanceTimersByTimeAsync(1000);
    await stopping;
  });

  /** The listeners the page added for one event, as the recorder registered them with the fake document. */
  function listenersOf(name: string): (() => void)[] {
    const calls = (document.addEventListener as unknown as { mock: { calls: [string, () => void][] } }).mock.calls;
    return calls.filter(([event]) => event === name).map(([, handler]) => handler);
  }

  it("on a shown page, the meter and timer are drawn at most twice a second, with the loudest peak of each step", async () => {
    await record({ title: "Sprint review", day: "2026-12-27", kind: "sprint" }, 3);
    // Each block is a quarter second; the meter is drawn only after every second block, so the state is read after each one.
    const levels: number[] = [];
    let last = useRecorder();
    worklet?.port.onmessage?.({ data: { samples: new Int16Array(4000), peak: 0.1 } });
    let now = useRecorder();
    if (now !== last) levels.push(now.level);
    last = now;
    worklet?.port.onmessage?.({ data: { samples: new Int16Array(4000), peak: 0.4 } });
    now = useRecorder();
    if (now !== last) levels.push(now.level);
    last = now;
    worklet?.port.onmessage?.({ data: { samples: new Int16Array(4000), peak: 0.2 } });
    now = useRecorder();
    if (now !== last) levels.push(now.level);
    last = now;
    worklet?.port.onmessage?.({ data: { samples: new Int16Array(4000), peak: 0.3 } });
    now = useRecorder();
    if (now !== last) levels.push(now.level);
    last = now;
    worklet?.port.onmessage?.({ data: { samples: new Int16Array(4000), peak: 0.05 } });
    now = useRecorder();
    if (now !== last) levels.push(now.level);
    last = now;
    worklet?.port.onmessage?.({ data: { samples: new Int16Array(4000), peak: 0.02 } });
    now = useRecorder();
    if (now !== last) levels.push(now.level);
    last = now;
    worklet?.port.onmessage?.({ data: { samples: new Int16Array(4000), peak: 0.6 } });
    now = useRecorder();
    if (now !== last) levels.push(now.level);
    last = now;
    worklet?.port.onmessage?.({ data: { samples: new Int16Array(4000), peak: 0.1 } });
    now = useRecorder();
    if (now !== last) levels.push(now.level);
    expect(levels).toEqual([0.4, 0.3, 0.05, 0.6]);

    const stopping = stop();
    await vi.advanceTimersByTimeAsync(1000);
    await stopping;
  });

  it("a page that shows only the id or the status keeps the same state through meter steps", async () => {
    await record({ title: "Sprint review", day: "2026-12-27", kind: "sprint" }, 3);
    const id = useRecorder("id");
    const status = useRecorder("status");
    worklet?.port.onmessage?.({ data: { samples: new Int16Array(4000), peak: 0.5 } });
    worklet?.port.onmessage?.({ data: { samples: new Int16Array(4000), peak: 0.5 } });
    expect(useRecorder("id")).toBe(id);
    expect(useRecorder("status")).toBe(status);

    await pause(true);
    expect(useRecorder("status")).not.toBe(status);
    expect(useRecorder("status").status).toBe("paused");

    const stopping = stop();
    await vi.advanceTimersByTimeAsync(1000);
    await stopping;
  });

  it("while the page is hidden, the meter, timer, saved seconds and words stay as they were until it is shown", async () => {
    fetchMock.mockResolvedValueOnce({
      ok: true,
      status: 200,
      headers: new Headers(),
      json: async () => ({ words: ["hello"] }),
    } as unknown as Response);
    await record({ title: "Sprint review", day: "2026-12-27", kind: "sprint" }, 3);
    const before = useRecorder();

    (document as { hidden: boolean }).hidden = true;
    worklet?.port.onmessage?.({ data: { samples: new Int16Array(4000), peak: 0.9 } });
    worklet?.port.onmessage?.({ data: { samples: new Int16Array(4000), peak: 0.9 } });
    await vi.advanceTimersByTimeAsync(2000); // a send is answered while hidden
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(useRecorder()).toBe(before);

    (document as { hidden: boolean }).hidden = false;
    for (const show of listenersOf("visibilitychange")) show();
    const shown = useRecorder();
    expect(shown.seconds).toBe(0.5);
    expect(shown.saved).toBe(0.5);
    expect(shown.words).toEqual(["hello"]);

    const stopping = stop();
    await vi.advanceTimersByTimeAsync(1000);
    await stopping;
  });

  it("on mains with the page shown, sends every two seconds", async () => {
    await record({ title: "Sprint review", day: "2026-12-27", kind: "sprint" }, 3);
    pushSound(4000);
    await vi.advanceTimersByTimeAsync(1999);
    expect(fetchMock).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(fetchMock).toHaveBeenCalledWith("/api/sound/1?at=0", expect.anything());

    const stopping = stop();
    await vi.advanceTimersByTimeAsync(1000);
    await stopping;
  });

  it("sends every sample the worklet gave, the block handed over at Stop included", async () => {
    await record({ title: "Sprint review", day: "2026-12-27", kind: "sprint" }, 3);
    for (let i = 0; i < 8; i++) pushSound(4000);

    const stopping = stop();
    await vi.advanceTimersByTimeAsync(1000);
    await stopping;

    const sent = fetchMock.mock.calls.reduce((total, [, init]) => total + ((init as RequestInit).body as Blob).size, 0);
    expect(sent).toBe((32_000 + 128) * 2);
  });

  it("opens the audio at 16 kHz with the playback latency hint", async () => {
    contextOptions = undefined;
    await record({ title: "Sprint review", day: "2026-12-27", kind: "sprint" }, 3);
    expect(contextOptions).toEqual({ sampleRate: 16000, latencyHint: "playback" });

    const stopping = stop();
    await vi.advanceTimersByTimeAsync(1000);
    await stopping;
  });

  it("after Go on, the meter shows no peak from before the pause", async () => {
    await record({ title: "Sprint review", day: "2026-12-27", kind: "sprint" }, 3);
    worklet?.port.onmessage?.({ data: { samples: new Int16Array(4000), peak: 0.9 } });
    await pause(true);
    await pause(false);

    worklet?.port.onmessage?.({ data: { samples: new Int16Array(4000), peak: 0.1 } });
    worklet?.port.onmessage?.({ data: { samples: new Int16Array(4000), peak: 0.05 } });
    expect(useRecorder().level).toBe(0.1);

    const stopping = stop();
    await vi.advanceTimersByTimeAsync(1000);
    await stopping;
  });
});

describe("recorder worklet", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("posts the part-filled block when asked to hand over, so no sound is lost", async () => {
    const registered: { Recorder?: new () => FakeWorkletProcessor } = {};
    vi.stubGlobal("AudioWorkletProcessor", FakeWorkletProcessor);
    vi.stubGlobal("registerProcessor", (_name: string, Recorder: new () => FakeWorkletProcessor) => {
      registered.Recorder = Recorder;
    });
    vi.resetModules();
    await import("../public/recorder-worklet.js");
    if (!registered.Recorder) throw new Error("the worklet was not registered");
    const processor = new registered.Recorder();

    processor.process([[new Float32Array(4128)]]);
    processor.port.onmessage?.({ data: "hand over" });

    const posted = processor.port.postMessage.mock.calls.reduce((sum, [message]) => sum + message.samples.length, 0);
    expect(posted).toBe(4128);
  });
});

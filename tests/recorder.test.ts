import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { pause, record, stop } from "@/app/meetings/recorder";

const actions = vi.hoisted(() => ({
  startRecording: vi.fn(),
  startTranscript: vi.fn(),
}));
vi.mock("@/app/meetings/actions", () => actions);

// Stand-ins for the browser pieces a recording touches, so the test can drive the worklet by hand.
let worklet: FakeWorkletNode | undefined;

class FakeWorkletNode {
  port = { onmessage: null as ((e: { data: unknown }) => void) | null };
  constructor() {
    worklet = this;
  }
}

class FakeAudioContext {
  audioWorklet = { addModule: vi.fn(async () => {}) };
  suspend = vi.fn(async () => {});
  resume = vi.fn(async () => {});
  close = vi.fn(async () => {});
  createMediaStreamSource = () => ({ connect: () => {} });
}

const track = { stop: vi.fn(), addEventListener: vi.fn() };
const stream = { getTracks: () => [track], getAudioTracks: () => [track] };
const fetchMock = vi.fn(async (_url: string, _init?: RequestInit) => new Response(null, { status: 204 }));

describe("recorder", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.clearAllMocks();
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
    await vi.advanceTimersByTimeAsync(1000); // the timer runs on an empty queue
    await pause(false);

    worklet?.port.onmessage?.({ data: { samples: new Int16Array(4000), peak: 0.5 } });
    await vi.advanceTimersByTimeAsync(1000);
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
});

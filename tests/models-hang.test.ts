import { mkdtempSync, rmSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ReactElement } from "react";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { Offer } from "@/lib/meetings/models";
import { en } from "@/strings/en";

// There is no DOM here, so the component is called by hand. Each call keeps its state in its own slots, which the mocked hooks reuse.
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
  // The words come from the strings provider; with no page around it the English words are the ones shown.
  useContext: () => en,
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: () => {} }) }));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));

const dir = mkdtempSync(join(tmpdir(), "muster-models-hang-"));
let ollama: Server;
let tags: { name: string }[] = [];
let liteAnswers = false;
let db: typeof import("@/lib/db");
let GET: typeof import("@/app/api/models/route").GET;
let SummaryOffer: typeof import("@/app/meetings/[id]/summarise").SummaryOffer;

beforeAll(async () => {
  ollama = createServer((_req, res) => res.end(JSON.stringify({ models: tags })));
  await new Promise<void>((ok) => ollama.listen(0, "127.0.0.1", ok));
  process.env.MUSTER_OLLAMA_PORT = String((ollama.address() as AddressInfo).port);
  process.env.MUSTER_DATA_DIR = dir;
  db = await import("@/lib/db");
  ({ GET } = await import("@/app/api/models/route"));
  ({ SummaryOffer } = await import("@/app/meetings/[id]/summarise"));
  db.setMode("live");
  db.saveSettings({ llmUrl: LITE_URL });
});
afterAll(() => {
  ollama.close();
  rmSync(dir, { recursive: true, force: true });
});
afterEach(() => vi.unstubAllGlobals());
beforeEach(() => {
  tags = [{ name: "small:4b" }];
  liteAnswers = false;
  // Only the LiteLLM address is held: its request never answers and gives up only when its own timeout fires.
  vi.stubGlobal("fetch", (input: unknown, init?: RequestInit) => {
    const url = String(input);
    if (url.startsWith("/api/models")) return GET(new Request(new URL(url, ORIGIN)));
    if (liteAnswers) return Promise.resolve(Response.json({ data: [{ id: "team/chat" }] }));
    return new Promise<Response>((_, reject) =>
      init?.signal?.addEventListener("abort", () => reject(new Error("aborted"))),
    );
  });
});

const ORIGIN = "http://localhost:4747";
const LITE_URL = "http://litellm.test";
const LITE = "litellm:team/chat";
const LOCAL = "ollama:small:4b";
const props = { meetingId: 1, job: null, preferred: "", again: false, unnamed: false, from: "live" as const };

/** Replies are sent by hand, so the test decides which one arrives first. */
function gate() {
  const waiting = new Map<string, (r: Response) => void>();
  vi.stubGlobal("fetch", (input: unknown) => new Promise<Response>((ok) => waiting.set(String(input), ok)));
  return (url: string, body: Offer & { more?: boolean }) => waiting.get(url)!(Response.json(body));
}
const pause = () => new Promise((done) => setTimeout(done, 100));

type Shown = { offer: Offer | null; onCheck: () => void; effects: (() => unknown)[] };
function render(slots: unknown[]): Shown {
  hooks.slots = slots;
  hooks.cursor = 0;
  hooks.effects = [];
  const el = SummaryOffer({ ...props, ask: true }) as ReactElement<{ offer: Offer | null; onCheck: () => void }>;
  return { offer: el.props.offer, onCheck: el.props.onCheck, effects: hooks.effects };
}
/** The first render, then its effects run, as React does after the page is drawn. */
function mount(slots: unknown[] = []): unknown[] {
  render(slots).effects.forEach((run) => {
    run();
  });
  return slots;
}
const ids = (o: Offer | null) => o?.models.map((m) => m.id) ?? null;
const shown = (slots: unknown[]) => ids(render(slots).offer);

describe("the model list does not wait for LiteLLM", () => {
  it("offers a local model within 3 s while LiteLLM never answers", async () => {
    const slots = mount();
    await vi.waitFor(() => expect(shown(slots)).toEqual([LOCAL]), { timeout: 3000 });
  });

  it("offers it again after Check again, while LiteLLM still never answers", async () => {
    const slots = mount();
    await vi.waitFor(() => expect(shown(slots)).toEqual([LOCAL]), { timeout: 3000 });
    render(slots).onCheck();
    await vi.waitFor(() => expect(shown(slots)).toEqual([LOCAL]), { timeout: 3000 });
  });

  it("holds both lists once LiteLLM answers", async () => {
    liteAnswers = true;
    const slots = mount();
    await vi.waitFor(() => expect(shown(slots)).toEqual([LITE, LOCAL]), { timeout: 3000 });
  });
});

describe("LiteLLM answers with no model that writes", () => {
  it("gives the reason next to the local model", async () => {
    vi.stubGlobal("fetch", () => Promise.resolve(Response.json({ data: [] })));
    const { listModels } = await import("@/lib/meetings/models");
    const offer = await listModels();
    expect(offer.models.map((m) => m.id)).toEqual([LOCAL]);
    expect(offer.problem).toMatch(/^This key has no models assigned\.\n\nAddress: /);
  });
});

describe("replies that arrive out of order", () => {
  it("keeps the full list when a late local-only reply comes in", async () => {
    const reply = gate();
    const slots = mount();
    const both = [
      { id: LITE, name: "team/chat" },
      { id: LOCAL, name: "small:4b (this computer)" },
    ];
    reply("/api/models", { models: both, problem: "" });
    await vi.waitFor(() => expect(shown(slots)).toEqual([LITE, LOCAL]));
    reply("/api/models?local=1", { models: [{ id: LOCAL, name: "small:4b (this computer)" }], problem: "" });
    await pause();
    expect(shown(slots)).toEqual([LITE, LOCAL]);
  });

  it("stays empty until the full reply when no local model is installed", async () => {
    const reply = gate();
    const slots = mount();
    reply("/api/models?local=1", { models: [], problem: "" });
    await pause();
    expect(shown(slots)).toBeNull();
    reply("/api/models", { models: [{ id: LITE, name: "team/chat" }], problem: "" });
    await vi.waitFor(() => expect(shown(slots)).toEqual([LITE]));
  });

  it("ignores an empty local reply that comes after the full one", async () => {
    const reply = gate();
    const slots = mount();
    reply("/api/models", { models: [{ id: LITE, name: "team/chat" }], problem: "" });
    await vi.waitFor(() => expect(shown(slots)).toEqual([LITE]));
    reply("/api/models?local=1", { models: [], problem: "", more: true });
    await pause();
    expect(shown(slots)).toEqual([LITE]);
    expect(render(slots).offer?.waiting).toBeUndefined();
  });
});

describe("no local model while LiteLLM is silent", () => {
  beforeEach(() => {
    tags = [];
  });

  it("says so within 3 s and still waits for LiteLLM", async () => {
    const slots = mount();
    await vi.waitFor(() => expect(render(slots).offer?.waiting).toBe(true), { timeout: 3000 });
    expect(shown(slots)).toEqual([]);
  });

  it("says so again after Check again", async () => {
    const slots = mount();
    await vi.waitFor(() => expect(render(slots).offer?.waiting).toBe(true), { timeout: 3000 });
    render(slots).onCheck();
    await vi.waitFor(() => expect(render(slots).offer?.waiting).toBe(true), { timeout: 3000 });
  });

  it("offers the LiteLLM model when it arrives", async () => {
    const reply = gate();
    const slots = mount();
    reply("/api/models?local=1", { models: [], problem: "", more: true });
    await vi.waitFor(() => expect(render(slots).offer?.waiting).toBe(true));
    reply("/api/models", { models: [{ id: LITE, name: "team/chat" }], problem: "" });
    await vi.waitFor(() => expect(shown(slots)).toEqual([LITE]));
    expect(render(slots).offer?.waiting).toBeUndefined();
  });

  it("shows LiteLLM's problem when its full reply has no model", async () => {
    const reply = gate();
    const slots = mount();
    reply("/api/models?local=1", { models: [], problem: "", more: true });
    await vi.waitFor(() => expect(render(slots).offer?.waiting).toBe(true));
    reply("/api/models", { models: [], problem: "x" });
    await vi.waitFor(() => expect(render(slots).offer?.problem).toBe("x"));
    expect(render(slots).offer?.waiting).toBeUndefined();
  });
});

describe("the local list says whether LiteLLM will be asked", () => {
  it("is true only with a LiteLLM address", async () => {
    const get = async () => {
      const res = await GET(new Request(`${ORIGIN}/api/models?local=1`));
      return (await res.json()) as Offer & { more?: boolean };
    };
    expect((await get()).more).toBe(true);
    db.saveSettings({ llmUrl: "" });
    try {
      expect((await get()).more).toBe(false);
    } finally {
      db.saveSettings({ llmUrl: LITE_URL });
    }
  });
});

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { isValidElement, type ReactElement } from "react";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => undefined }) }));

import { Explain } from "@/components/explain";
import { Button } from "@/components/ui";
import type { Offer } from "@/lib/meetings/models";
import { en } from "@/strings/en";

// There is no DOM here, so the component is called by hand. Each call keeps its state in its own slots, which the mocked hooks reuse.
const hooks = vi.hoisted(() => ({ slots: [] as unknown[], cursor: 0, effects: [] as (() => unknown)[] }));
const mocks = vi.hoisted(() => ({ listModels: vi.fn(), refresh: vi.fn(), transition: vi.fn() }));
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
  useTransition: () => [false, mocks.transition],
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: mocks.refresh }) }));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("@/lib/meetings/models", () => ({ listModels: mocks.listModels }));
vi.mock("@/components/strings", () => ({ useStrings: () => en }));

const dir = mkdtempSync(join(tmpdir(), "muster-summary-route-"));
let db: typeof import("@/lib/db");
let store: typeof import("@/lib/meetings/store");
let actions: typeof import("@/app/meetings/actions");
let Summarise: typeof import("@/app/meetings/[id]/summarise").Summarise;

beforeAll(async () => {
  process.env.MUSTER_DATA_DIR = dir;
  db = await import("@/lib/db");
  store = await import("@/lib/meetings/store");
  actions = await import("@/app/meetings/actions");
  ({ Summarise } = await import("@/app/meetings/[id]/summarise"));
  db.setMode("live");
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));
afterEach(() => vi.unstubAllGlobals());

const ORIGIN = "http://localhost:4747";
const MODEL = "litellm:team/chat";
const GONE = "That meeting no longer exists.";
const about = { title: "Retro", day: "2026-01-05", kind: "retro" as const };
const transcript = { voices: ["S1"], lines: [{ voice: 0, at: 0, text: "Reviews are slow." }], seconds: 10 };
const offer: Offer = { models: [{ id: MODEL, name: "team/chat" }], problem: "" };

/** Calls POST /api/summary. The Origin is this computer's unless `origin` says otherwise; `null` sends none. */
async function post(body: unknown, origin: string | null = ORIGIN) {
  const headers = new Headers({ host: "localhost:4747", "content-type": "application/json" });
  if (origin !== null) headers.set("origin", origin);
  // Imported here, so that without the route the other tests still run and fail for their own reason.
  const { POST } = await import("@/app/api/summary/route");
  const res = await POST(
    new Request("http://localhost:4747/api/summary", { method: "POST", headers, body: JSON.stringify(body) }),
  );
  return { status: res.status, body: (await res.json()) as Record<string, unknown> };
}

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

describe("POST /api/summary", () => {
  beforeEach(() => {
    mocks.listModels.mockReset();
    mocks.listModels.mockResolvedValue(offer);
  });

  it("refuses a wrong or missing Origin with 403, before anything else", async () => {
    const id = store.addMeeting(about, transcript);
    const body = { id, model: MODEL, fresh: true };
    expect(await post(body, "http://evil.example:4747")).toEqual({ status: 403, body: { message: "Not allowed." } });
    expect(await post(body, "null")).toMatchObject({ status: 403 });
    expect(await post(body, null)).toMatchObject({ status: 403 });
    expect(mocks.listModels).not.toHaveBeenCalled();
    expect(store.runningJob()).toBeNull();
    store.deleteMeeting(id);
  });

  it("gives GONE and starts no job when the meeting is deleted while the model list is pending", async () => {
    const id = store.addMeeting(about, transcript);
    let answer!: (o: Offer) => void;
    mocks.listModels.mockReturnValueOnce(new Promise<Offer>((ok) => (answer = ok)));
    const pending = post({ id, model: MODEL, fresh: true, from: "live" });
    await vi.waitFor(() => expect(mocks.listModels).toHaveBeenCalledTimes(1));
    // A save in the tab goes through while the model list is still pending.
    store.deleteMeeting(id);
    answer(offer);
    expect((await pending).body).toEqual({ ok: false, message: GONE });
    expect(store.runningJob()).toBeNull();
  });
});

describe("the meeting page does not wait for the model list", () => {
  it("opens a meeting with a transcript while LiteLLM never answers", async () => {
    const id = store.addMeeting(about, transcript);
    mocks.listModels.mockReturnValueOnce(new Promise<Offer>(() => {}));
    const { default: MeetingPage } = await import("@/app/meetings/[id]/page");
    const opened = MeetingPage({ params: Promise.resolve({ id: String(id) }) }).then(() => "opened");
    let timer!: ReturnType<typeof setTimeout>;
    const late = new Promise<string>((done) => (timer = setTimeout(() => done("still waiting"), 1000)));
    expect(await Promise.race([opened, late])).toBe("opened");
    clearTimeout(timer);
    store.deleteMeeting(id);
  });
});

describe("a LiteLLM problem shows next to the local models", () => {
  it("says why LiteLLM is missing and offers Check again, with Write the summary still there", () => {
    const check = vi.fn();
    const partial: Offer = {
      models: [{ id: "ollama:small:4b", name: "small:4b (this computer)" }],
      problem: "Could not reach LiteLLM.",
    };
    const slots: unknown[] = [];
    const page = render(
      Summarise,
      {
        meetingId: 1,
        job: null,
        offer: partial,
        onCheck: check,
        preferred: "",
        again: false,
        unnamed: false,
        from: "live" as const,
      },
      slots,
    );
    const all = elements(page);
    // The problem is shown by the Explain component, which is not run here: its text prop is what the screen shows.
    expect(all.some((el) => el.type === Explain && el.props.text === "Could not reach LiteLLM.")).toBe(true);
    const again = all.find((el) => el.type === Button && text(el.props.children) === "Check again")!;
    expect(again).toBeDefined();
    (again.props.onClick as () => void)();
    expect(check).toHaveBeenCalledTimes(1);
    expect(all.some((el) => el.type === Button && text(el.props.children) === "Write the summary")).toBe(true);
  });
});

describe("the summary start is a route, not a server action", () => {
  it("exports no startSummary from the meeting actions", () => {
    expect(actions).not.toHaveProperty("startSummary");
  });

  it("sends Write the summary as one plain request, in no transition, and holds the buttons", async () => {
    const id = store.addMeeting(about, transcript);
    const fetched = vi.fn(() => new Promise<Response>(() => {}));
    vi.stubGlobal("fetch", fetched);
    const props = {
      meetingId: id,
      job: null,
      offer,
      onCheck: () => {},
      preferred: "",
      again: false,
      unnamed: false,
      from: "live" as const,
    };
    const slots: unknown[] = [];
    const write = () =>
      elements(render(Summarise, props, slots)).find(
        (el) => el.type === Button && text(el.props.children) === "Write the summary",
      )!;

    mocks.transition.mockClear();
    void (write().props.onClick as () => void)();
    await vi.waitFor(() => expect(fetched).toHaveBeenCalledTimes(1));

    const [url, init] = fetched.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("/api/summary");
    expect(init.method).toBe("POST");
    expect(JSON.parse(init.body as string)).toEqual({ id, model: MODEL, fresh: true, from: "live" });
    expect(mocks.transition).not.toHaveBeenCalled();
    expect(write().props.disabled).toBe(true);
    expect(mocks.refresh).not.toHaveBeenCalled();
    store.deleteMeeting(id);
  });
});

describe("a hint about unchecked suggested names", () => {
  const HINT = "Some suggested names are not checked yet";
  const base = {
    meetingId: 1,
    job: null,
    offer,
    onCheck: () => {},
    preferred: "",
    again: false,
    unnamed: false,
    from: "live" as const,
  };

  it("shows the hint and keeps Write the summary enabled when a name is unchecked", () => {
    const page = render(Summarise, { ...base, unchecked: true }, []);
    expect(text(page)).toContain(HINT);
    const write = elements(page).find((el) => el.type === Button && text(el.props.children) === "Write the summary")!;
    expect(write).toBeDefined();
    expect(write.props.disabled).toBe(false);
  });

  it("does not show the hint when unchecked is false or left out", () => {
    expect(text(render(Summarise, { ...base, unchecked: false }, []))).not.toContain(HINT);
    expect(text(render(Summarise, base, []))).not.toContain(HINT);
  });

  it("shows the hint together with Write it again", () => {
    const page = render(Summarise, { ...base, again: true, unchecked: true }, []);
    expect(text(page)).toContain(HINT);
    expect(elements(page).some((el) => el.type === Button && text(el.props.children) === "Write it again")).toBe(true);
  });

  it("the meeting page passes unchecked to the offer until the name is confirmed", async () => {
    const { default: MeetingPage } = await import("@/app/meetings/[id]/page");
    const { SummaryOffer } = await import("@/app/meetings/[id]/summarise");
    const id = store.addMeeting(about, transcript);
    const voiceId = store.listVoices(id)[0]!.id;
    db.db().prepare("UPDATE voice SET name='Ana', suggested=1 WHERE id=?").run(voiceId);

    const find = (node: unknown): ReactElement<{ unchecked?: boolean }> | undefined => {
      if (Array.isArray(node)) {
        for (const n of node) {
          const hit = find(n);
          if (hit) return hit;
        }
        return undefined;
      }
      if (isValidElement<Record<string, unknown>>(node)) {
        if (node.type === SummaryOffer) return node as ReactElement<{ unchecked?: boolean }>;
        return find(node.props);
      }
      if (node && typeof node === "object") {
        for (const v of Object.values(node)) {
          const hit = find(v);
          if (hit) return hit;
        }
      }
      return undefined;
    };
    const open = async () => find(await MeetingPage({ params: Promise.resolve({ id: String(id) }) }))!;

    expect((await open()).props.unchecked).toBe(true);
    expect(store.confirmVoice(voiceId)).toBe(true);
    expect((await open()).props.unchecked).toBe(false);
    store.deleteMeeting(id);
  });
});

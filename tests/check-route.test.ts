import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ checkGithub: vi.fn(), latestBuild: vi.fn() }));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("@/lib/update", async (original) => ({
  ...(await original<typeof import("@/lib/update")>()),
  installed: () => ({ root: dir, build: 37 }),
  systemOf: () => "linux",
  latestBuild: mocks.latestBuild,
}));
vi.mock("@/lib/sync/github", () => ({ checkGithub: mocks.checkGithub, githubNet: () => ({}) }));

const dir = mkdtempSync(join(tmpdir(), "muster-check-route-"));
let db: typeof import("@/lib/db");
let route: typeof import("@/app/api/check/route");
let settings: typeof import("@/app/settings/actions");

beforeAll(async () => {
  process.env.MUSTER_DATA_DIR = dir;
  db = await import("@/lib/db");
  route = await import("@/app/api/check/route");
  settings = await import("@/app/settings/actions");
  db.setMode("live");
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));
afterEach(() => vi.unstubAllGlobals());

const ORIGIN = "http://localhost:4747";
const LLM_URL = "https://llm.example.com";
const GITHUB = { what: "github", host: "github.com", auth: "cli", repos: "acme/web" };

const form = (fields: Record<string, string>) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(fields)) f.set(k, v);
  return f;
};

/** Calls POST /api/check. The Origin is this computer's unless `origin` says otherwise; `null` sends none. */
async function check(fields: Record<string, string>, origin: string | null = ORIGIN) {
  const headers = new Headers({ host: "localhost:4747" });
  if (origin !== null) headers.set("origin", origin);
  const res = await route.POST(
    new Request("http://localhost:4747/api/check", { method: "POST", headers, body: form(fields) }),
  );
  return { status: res.status, body: (await res.json()) as Record<string, unknown> };
}

const never = () => new Promise<never>(() => {});
/** The answer, or "still waiting" after a second. */
const within = <T>(p: Promise<T>) =>
  Promise.race([p, new Promise<string>((done) => setTimeout(() => done("still waiting"), 1000))]);

describe("POST /api/check", () => {
  let fetchSpy: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    db.db("live").exec("DELETE FROM setting; DELETE FROM secret;");
    mocks.checkGithub.mockReset();
    fetchSpy = vi.fn(never);
    vi.stubGlobal("fetch", fetchSpy);
  });

  it("checks GitHub with what is on screen and says what it found", async () => {
    mocks.checkGithub.mockResolvedValue("ann");
    expect((await check(GITHUB)).body).toEqual({
      ok: true,
      message: "Connected to github.com as ann. The repository can be read.",
    });
    expect(mocks.checkGithub).toHaveBeenCalledWith(
      expect.objectContaining({ host: "github.com", token: "" }),
      expect.anything(),
      ["acme/web"],
    );
  });

  it("waits for a GitHub check that never answers, and still saves the working week", async () => {
    mocks.checkGithub.mockReturnValue(never());
    const pending = check(GITHUB);
    await vi.waitFor(() => expect(mocks.checkGithub).toHaveBeenCalledTimes(1));
    expect(await within(pending)).toBe("still waiting");
    expect(await within(settings.saveWorkWeek("live", form({ day: "1" })))).toEqual({
      ok: true,
      message: "Working week saved.",
    });
    expect(db.getSettings().workWeek).toEqual([1]);
  });

  it("waits for an update check that GitHub never answers, and still saves the working week", async () => {
    mocks.latestBuild.mockReturnValue(never());
    const pending = check({ what: "update", force: "on" });
    await vi.waitFor(() => expect(mocks.latestBuild).toHaveBeenCalledTimes(1));
    expect(await within(pending)).toBe("still waiting");
    expect(await within(settings.saveWorkWeek("live", form({ day: "3" })))).toEqual({
      ok: true,
      message: "Working week saved.",
    });
    expect(db.getSettings().workWeek).toEqual([3]);
  });

  it("saves LiteLLM without waiting for the server, and a LiteLLM check can wait meanwhile", async () => {
    const saved = await within(settings.saveLlm(form({ url: LLM_URL, token: "token-12345678" })));
    expect(saved).toEqual({ ok: true, saved: true, message: "Saved." });
    expect(fetchSpy).not.toHaveBeenCalled();
    const pending = check({ what: "llm" });
    expect(await within(pending)).toBe("still waiting");
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(await within(settings.saveWorkWeek("live", form({ day: "2" })))).toEqual({
      ok: true,
      message: "Working week saved.",
    });
  });

  it("refuses a wrong or missing Origin with 403, before anything else", async () => {
    expect(await check(GITHUB, "http://evil.example:4747")).toEqual({
      status: 403,
      body: { message: "Not allowed." },
    });
    expect(await check(GITHUB, "null")).toMatchObject({ status: 403 });
    expect(await check(GITHUB, null)).toMatchObject({ status: 403 });
    expect(mocks.checkGithub).not.toHaveBeenCalled();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("refuses in the sample team without calling out", async () => {
    db.setMode("demo");
    const github = await check(GITHUB);
    const llm = await check({ what: "llm" });
    db.setMode("live");
    expect(github.body).toMatchObject({ ok: false, message: expect.stringMatching(/sample team/) });
    expect(llm.body).toMatchObject({ ok: false, message: expect.stringMatching(/sample team/) });
    expect(mocks.checkGithub).not.toHaveBeenCalled();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("refuses a check that is neither github nor llm", async () => {
    expect(await check({ what: "everything" })).toMatchObject({ status: 400 });
    expect(mocks.checkGithub).not.toHaveBeenCalled();
  });
});

describe("the check is a route, not a server action in a transition", () => {
  const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");

  it("exports no checkGithubConnection from the settings actions", () => {
    expect(settings).not.toHaveProperty("checkGithubConnection");
  });

  it("runs the checks outside start(...) in connections.tsx and form.tsx", () => {
    const connections = read("../src/app/settings/connections.tsx");
    const form = read("../src/app/settings/form.tsx");
    expect(connections).not.toContain('run("check"');
    expect(connections).toContain('runSync("check"');
    expect(form).toContain('runSync("save"');
    expect(form).toContain('requestCheck("llm")');
  });
});

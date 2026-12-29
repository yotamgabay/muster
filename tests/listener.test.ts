import { EventEmitter } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PassThrough } from "node:stream";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

// No worker is started here: spawn is replaced by a fake child that the test writes reports to.
const mocks = vi.hoisted(() => ({ spawn: vi.fn() }));
vi.mock("node:child_process", async (original) => ({
  ...(await original<typeof import("node:child_process")>()),
  spawn: mocks.spawn,
}));

const dir = mkdtempSync(join(tmpdir(), "troop-listener-"));
let db: typeof import("@/lib/db");
let store: typeof import("@/lib/knowledge/store");
let listener: typeof import("@/lib/knowledge/listener");

beforeAll(async () => {
  process.env.MUSTER_DATA_DIR = dir;
  db = await import("@/lib/db");
  store = await import("@/lib/knowledge/store");
  listener = await import("@/lib/knowledge/listener");
  db.setMode("live");
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));

type Fake = EventEmitter & { stdin: PassThrough; stdout: PassThrough; kill: ReturnType<typeof vi.fn>; pid?: number };
let made: Fake[] = [];
const fake = (): Fake => {
  const child = Object.assign(new EventEmitter(), {
    stdin: new PassThrough(),
    stdout: new PassThrough(),
    kill: vi.fn(),
    pid: undefined,
  }) as Fake;
  made.push(child);
  return child;
};
beforeEach(() => {
  made = [];
  mocks.spawn.mockReset();
  mocks.spawn.mockImplementation(() => fake());
});

const sound = new Uint8Array(3_200);
/** Writes one report line, as the worker does on stdout. */
const say = (child: Fake, report: object) => child.stdout.write(`${JSON.stringify(report)}\n`);
const settle = () => new Promise((done) => setTimeout(done, 30));

describe("the listener", () => {
  it("keeps only the passages that match, as one note each", async () => {
    listener.feed(sound);
    const [child] = made;
    expect(child).toBeDefined();
    if (!child) return;
    say(child, { passage: "We decided to close ABC-12 because it is done" });
    say(child, { passage: "We decided because it is simpler" });
    await vi.waitFor(() => expect(store.listNotes().map((n) => n.topic)).toEqual(["ABC-12"]));
    await settle();
    expect(store.listNotes()).toHaveLength(1);
    listener.stop();
  });

  it("forget drops the part still open, even after listening stopped", async () => {
    listener.feed(sound);
    const child = made.at(-1);
    expect(child).toBeDefined();
    if (!child) return;
    listener.stop();
    listener.forget();
    expect(child.kill).toHaveBeenCalled();
    // The worker still talks after it was killed: what it says is dropped.
    say(child, { passage: "We decided to close ABC-12 because it is done" });
    await settle();
    expect(store.listNotes()).toEqual([]);
  });
});

describe("an older database", () => {
  it("gets the knowledge table when it is opened, and lists no notes", async () => {
    // The file as an older version made it: the same database, without the table.
    db.db("live").exec("DROP TABLE knowledge");
    vi.resetModules();
    const fresh = await import("@/lib/db");
    fresh.setMode("live");
    const freshStore = await import("@/lib/knowledge/store");
    expect(freshStore.listNotes()).toEqual([]);
    expect(freshStore.addNote("ABC-12", "after the upgrade", Date.now())).toBeGreaterThan(0);
    expect(freshStore.listNotes().map((n) => n.text)).toEqual(["after the upgrade"]);
  });
});

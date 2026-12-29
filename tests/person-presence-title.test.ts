import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("next/navigation", () => ({
  notFound: () => {},
  useRouter: () => ({ push() {}, replace() {}, refresh() {} }),
  usePathname: () => "/people/1",
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => undefined }) }));
vi.mock("@/app/people/[id]/actions", () => ({ createNote: vi.fn(), removeNote: vi.fn(), tickNote: vi.fn() }));
// The Presence panel sits inside the "All statistics" dialog, which renders nothing while closed.
vi.mock("@/components/dialog-button", () => ({ DialogButton: ({ children }: { children: ReactNode }) => children }));

const dir = mkdtempSync(join(tmpdir(), "muster-person-presence-title-"));
let db: typeof import("@/lib/db");
let Page: typeof import("@/app/people/[id]/page").default;
let ana: number;

/** Thursday 8 January 2026, mid-morning: a working day. */
const NOW = new Date(2026, 0, 8, 10);

beforeAll(async () => {
  process.env.MUSTER_DATA_DIR = dir;
  db = await import("@/lib/db");
  Page = (await import("@/app/people/[id]/page")).default;
  db.setMode("live");
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
  ana = db.saveMember({
    name: "Ana",
    role: "",
    groupName: "",
    focus: 100,
    jiraAccountId: null,
    githubLogin: null,
    active: true,
  });
  db.setPresence([{ memberId: ana, day: "2026-01-07" }], "vacation");
  db.setPresence(
    [
      { memberId: ana, day: "2026-01-05" },
      { memberId: ana, day: "2026-01-06" },
    ],
    "office",
  );
});
afterAll(() => {
  vi.useRealTimers();
  rmSync(dir, { recursive: true, force: true });
});

const person = async (id: number) => {
  const page = await Page({ params: Promise.resolve({ id: String(id) }), searchParams: Promise.resolve({}) });
  // React puts comment markers between adjacent text pieces.
  return renderToStaticMarkup(page).replace(/<!-- -->/g, "");
};

describe("person page presence segment titles", () => {
  it("says 1 day for a status marked on one day, and 2 days for two", async () => {
    const html = await person(ana);
    expect(html).toContain('title="Vacation: 1 day"');
    expect(html).toContain('title="Office: 2 days"');
  });
});

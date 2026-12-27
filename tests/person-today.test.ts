import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("next/navigation", () => ({
  notFound: () => {},
  useRouter: () => ({ push() {}, replace() {}, refresh() {} }),
  usePathname: () => "/people/1",
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("@/app/people/[id]/actions", () => ({ createNote: vi.fn(), removeNote: vi.fn(), tickNote: vi.fn() }));

const dir = mkdtempSync(join(tmpdir(), "muster-person-today-"));
let db: typeof import("@/lib/db");
let Page: typeof import("@/app/people/[id]/page").default;
let ana: number;

beforeAll(async () => {
  process.env.MUSTER_DATA_DIR = dir;
  db = await import("@/lib/db");
  Page = (await import("@/app/people/[id]/page")).default;
  db.setMode("live");
  ana = db.saveMember({
    name: "Ana",
    role: "",
    groupName: "",
    focus: 100,
    jiraAccountId: null,
    githubLogin: null,
    active: true,
  });
});
afterAll(() => {
  vi.useRealTimers();
  rmSync(dir, { recursive: true, force: true });
});

const render = async () =>
  renderToStaticMarkup(await Page({ params: Promise.resolve({ id: String(ana) }), searchParams: Promise.resolve({}) }));

describe("person page: Today line", () => {
  it("leaves out Today and Not marked on an unmarked Saturday", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(2026, 0, 10, 10));
    const html = await render();
    expect(html).not.toContain("Today:");
    expect(html).not.toContain("Not marked");
  });

  it("shows Today and Not marked on an unmarked working day", async () => {
    vi.setSystemTime(new Date(2026, 0, 8, 10));
    const html = await render();
    expect(html).toContain("Today:");
    expect(html).toContain("Not marked");
  });

  it("leaves out Today on a weekday that is a team holiday", async () => {
    db.setHoliday("2026-01-07", "Company day");
    vi.setSystemTime(new Date(2026, 0, 7, 10));
    const html = await render();
    expect(html).not.toContain("Today:");
    db.setHoliday("2026-01-07", null);
  });

  it("shows Today and Office on a Saturday with a mark", async () => {
    db.setPresence([{ memberId: ana, day: "2026-01-10" }], "office");
    vi.setSystemTime(new Date(2026, 0, 10, 10));
    const html = await render();
    expect(html).toContain("Today:");
    expect(html).toContain("Office");
    vi.useRealTimers();
  });
});

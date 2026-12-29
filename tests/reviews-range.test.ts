import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { addDays, formatDay, today } from "@/lib/dates";
import type { Sprint } from "@/lib/types";

vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("next/navigation", () => ({
  notFound: () => {},
  useRouter: () => ({ push() {}, replace() {}, refresh() {} }),
  usePathname: () => "/reviews",
  useSearchParams: () => new URLSearchParams(),
}));

const dir = mkdtempSync(join(tmpdir(), "muster-reviews-range-"));
let db: typeof import("@/lib/db");
let ReviewsPage: typeof import("@/app/reviews/figures/page").default;

/** An instant at local noon, `n` days from today. */
function at(n: number): string {
  const [y = 0, m = 1, d = 1] = addDays(today(), n).split("-").map(Number);
  return new Date(y, m - 1, d, 12).toISOString();
}

beforeAll(async () => {
  process.env.MUSTER_DATA_DIR = dir;
  db = await import("@/lib/db");
  ReviewsPage = (await import("@/app/reviews/figures/page")).default;
  db.setMode("live");
});
afterAll(() => {
  rmSync(dir, { recursive: true, force: true });
});

/** The Reviews page for one period, rendered. Its header shows the sprint and dates with no GitHub data too. */
const page = async (period: string) =>
  renderToStaticMarkup(await ReviewsPage({ searchParams: Promise.resolve({ period }) }));

/** Saves a sprint into the Jira data, where the Reviews page finds its sprints. Same id replaces it. */
function saveSprint(sprint: Sprint) {
  db.saveJira({ issues: [], transitions: [], users: [], sprints: [sprint] });
}

describe("Reviews page wording for a one-day period", () => {
  it("writes the active sprint on its first day as one date", async () => {
    saveSprint({ id: 1, name: "S3", state: "active", startAt: at(0), endAt: at(13), completedAt: null });
    const day = formatDay(today());
    const html = await page("sprint");
    expect(html).toContain(`Sprint S3, ${day}`);
    expect(html).not.toContain(`${day} to ${day}`);
  });

  it("writes a closed sprint that starts and ends on one day as one date", async () => {
    saveSprint({ id: 2, name: "S4", state: "closed", startAt: at(0), endAt: at(0), completedAt: at(0) });
    const day = formatDay(today());
    const html = await page("last");
    expect(html).toContain(`Sprint S4, ${day}`);
    expect(html).not.toContain(`${day} to ${day}`);
  });

  it("keeps the from to to wording for a period of two or more days", async () => {
    saveSprint({ id: 1, name: "S3", state: "active", startAt: at(-1), endAt: at(12), completedAt: null });
    const html = await page("sprint");
    expect(html).toContain(`${formatDay(addDays(today(), -1))} to ${formatDay(today())}`);
  });
});

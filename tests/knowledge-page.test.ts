import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("next/navigation", () => ({
  notFound: () => {},
  useRouter: () => ({ push() {}, replace() {}, refresh() {} }),
  usePathname: () => "/",
  useSearchParams: () => new URLSearchParams(),
}));

const dir = mkdtempSync(join(tmpdir(), "troop-knowledge-page-"));
let db: typeof import("@/lib/db");
let KnowledgePage: typeof import("@/app/knowledge/page").default;

beforeAll(async () => {
  process.env.MUSTER_DATA_DIR = dir;
  db = await import("@/lib/db");
  KnowledgePage = (await import("@/app/knowledge/page")).default;
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));

describe("Knowledge page header", () => {
  it("sits directly under the layout, not inside a spaced box, so its gap is not doubled", () => {
    db.setMode("demo");
    const html = renderToStaticMarkup(KnowledgePage());
    expect(html.startsWith("<header")).toBe(true);
  });
});

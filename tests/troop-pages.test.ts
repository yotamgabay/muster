import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { type TeamRowView, TeamTable } from "@/app/team/team-table";
import { toggleClass } from "@/components/ask-tiles";
import { Tabs } from "@/components/tabs";
import { Figure, Info, Panel } from "@/components/ui";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: () => {}, replace: () => {} }),
  usePathname: () => "/team",
  useSearchParams: () => new URLSearchParams(),
}));

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");

const dana: TeamRowView = {
  id: 1,
  name: "Dana Cohen",
  role: "Backend",
  status: "office",
  doing: [{ key: "ENG-1", summary: "Fix login" }],
  usual: "A task usually takes 2 days",
  notes: 0,
};

describe("Troop look: section labels and figures", () => {
  it("renders a panel title as an 18px semibold heading", () => {
    const html = renderToStaticMarkup(Panel({ title: "Reviews", children: "x" }));
    expect(html).toMatch(/<h2 class="[^"]*text-lg font-semibold[^"]*">Reviews<\/h2>/);
    expect(html).not.toContain("uppercase");
  });

  it("keeps the Team table header in 13px dim text, not uppercase, and drops its grey band", () => {
    const html = renderToStaticMarkup(createElement(TeamTable, { rows: [dana], hasWork: true }));
    const thead = html.slice(html.indexOf("<thead"), html.indexOf("</thead>"));
    expect(thead).toContain("text-[13px]");
    expect(thead).not.toContain("uppercase");
    expect(thead).not.toContain("bg-sunk");
  });

  it("gives Today, Meetings, Reviews people and finished tickets the shared label header", () => {
    expect(read("../src/app/today.tsx")).toMatch(/<thead className=\{`\$\{labelClass\} text-start`\}>/);
    expect(read("../src/app/meetings/meeting-table.tsx")).toMatch(/<thead className=\{labelClass\}>/);
    expect(read("../src/app/reviews/page.tsx")).toMatch(/<thead className=\{labelClass\}>/);
    expect(read("../src/components/charts.tsx")).toMatch(/<thead className=\{`\$\{labelClass\} text-start`\}>/);
  });

  it("keeps the who-reviews-whom person headers out of uppercase", () => {
    const src = read("../src/components/review-charts.tsx");
    const head = src.match(/const head = "([^"]*)";/);
    expect(head).not.toBeNull();
    expect(head?.[1]).not.toContain("uppercase");
    expect(src).toMatch(/className=\{`whitespace-nowrap py-2 pe-3 text-start align-bottom \$\{labelClass\}`\}/);
  });

  it("renders a big figure extrabold", () => {
    const html = renderToStaticMarkup(createElement(Figure, { value: "3", label: "Open" }));
    expect(html).toContain("font-extrabold");
    expect(html).not.toContain("font-medium tabular-nums");
  });

  it("keeps the note behind an Info mark out of uppercase, even inside a label", () => {
    const html = renderToStaticMarkup(createElement(Info, undefined, "x"));
    const popover = html.match(/<span[^>]*popover="auto"[^>]*>/)?.[0] ?? "";
    expect(popover).toContain("normal-case");
    expect(popover).toContain("tracking-normal");
  });

  it("keeps the words typed in the meetings search out of uppercase", () => {
    expect(read("../src/app/meetings/page.tsx")).toMatch(/<bdi className="normal-case[^"]*">\{words\}<\/bdi>/);
  });
});

describe("Troop look: in-page tabs", () => {
  it("marks only the active tab with a brand underline", () => {
    const html = renderToStaticMarkup(
      createElement(Tabs, {
        label: "Views",
        tabs: [
          { id: "a", label: "Alpha", content: "x" },
          { id: "b", label: "Beta", content: "y" },
        ],
        initial: "a",
      }),
    );
    const alpha = html.match(/<button[^>]*>Alpha<\/button>/)?.[0] ?? "";
    const beta = html.match(/<button[^>]*>Beta<\/button>/)?.[0] ?? "";
    expect(alpha).toContain("border-brand");
    expect(alpha).toContain("font-semibold");
    expect(beta).not.toContain("border-brand");
    expect(html).toContain("border-b-[3px]");
  });
});

describe("Troop look: Ask windows", () => {
  it("puts the Ask panel's box in a purple band", () => {
    const src = read("../src/components/ask-panel.tsx");
    expect(src).toMatch(/data-ask-band[\s\S]*?bg-side/);
    expect(src).toContain("[&_[role=status]]:text-side-dim");
  });

  it("puts the palette's search box in the same purple band", () => {
    const src = read("../src/components/palette.tsx");
    expect(src).toMatch(/data-ask-band[\s\S]*?bg-side/);
  });

  it("gives the press-on toggle no pill shape and no ink fill", () => {
    expect(toggleClass).not.toContain("rounded-full");
    expect(toggleClass).not.toContain("bg-ink");
    expect(toggleClass).toContain("aria-pressed:bg-brand");
  });
});

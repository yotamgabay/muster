import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { FinishedTable } from "@/components/charts";
import type { Unit } from "@/lib/metrics";
import type { Issue, IssueFlow } from "@/lib/types";

type Done = IssueFlow & { doneDay: string };

const flow = (over: Partial<Omit<Done, "issue">> & { estimate?: number | null; key?: string } = {}): Done => {
  const { estimate = null, key = "A-1", ...rest } = over;
  return {
    issue: { key, summary: "Neutral task", url: `u/${key}`, estimate } as unknown as Issue,
    memberId: 1,
    pull: null,
    devStartedAt: null,
    startedAt: null,
    blockedSince: null,
    doneAt: null,
    devDays: null,
    reviewDays: null,
    cycleDays: null,
    ageDays: null,
    doneDay: "2026-01-06",
    ...rest,
  };
};

const render = (flows: Done[], unit: Unit, names?: Map<number, string>) =>
  renderToStaticMarkup(createElement(FinishedTable, { flows, unit, names }));

// A header cell's text is followed by its closing tag or a source mark, so "Review" cannot match a summary.
const hasHeader = (html: string, head: string) => new RegExp(`>${head}(<|$)`).test(html);

// Every body row must have as many cells as the header has cells.
const expectAligned = (html: string) => {
  const headerCells = html.match(/<th[\s>]/g)?.length ?? 0;
  const body = html.split("<tbody>")[1] ?? "";
  const rows = body.split("<tr").slice(1);
  for (const row of rows) expect(row.match(/<td[\s>]/g)?.length ?? 0).toBe(headerCells);
};

it("hides Estimate when no listed ticket has an estimate", () => {
  const html = render([flow({ devDays: 1, reviewDays: 2, cycleDays: 3 }), flow({ key: "A-2", devDays: 4 })], "days");
  expect(hasHeader(html, "Estimate")).toBe(false);
  expect(hasHeader(html, "Dev")).toBe(true);
  expectAligned(html);
  expect(html.match(/<td[\s>]/g)?.length).toBe(5 * 2);
});

it("keeps Estimate when one ticket has one, and shows a dash for the others", () => {
  const html = render([flow({ estimate: 2, devDays: 1 }), flow({ key: "A-2", estimate: null, devDays: 1 })], "days");
  expect(hasHeader(html, "Estimate")).toBe(true);
  expect(html.match(/>2d</g)?.length).toBe(1);
  expect(html.match(/>–</g)?.length).toBe(1);
  expectAligned(html);
});

it("never shows Estimate in tickets mode, even when a ticket has an estimate", () => {
  const html = render([flow({ estimate: 2, devDays: 1, reviewDays: 1, cycleDays: 1 })], "tickets");
  expect(hasHeader(html, "Estimate")).toBe(false);
  expect(html).not.toContain(">2d<");
  expectAligned(html);
});

it("hides Dev, Review and Cycle independently when every ticket is null in that column", () => {
  const onlyReview = render([flow({ reviewDays: 1 })], "tickets");
  expect(hasHeader(onlyReview, "Dev")).toBe(false);
  expect(hasHeader(onlyReview, "Review")).toBe(true);
  expect(hasHeader(onlyReview, "Cycle")).toBe(false);
  expectAligned(onlyReview);

  const onlyCycle = render([flow({ cycleDays: 2 })], "tickets");
  expect(hasHeader(onlyCycle, "Dev")).toBe(false);
  expect(hasHeader(onlyCycle, "Review")).toBe(false);
  expect(hasHeader(onlyCycle, "Cycle")).toBe(true);
  expectAligned(onlyCycle);

  const onlyDev = render([flow({ devDays: 3 }), flow({ key: "A-2", cycleDays: null })], "tickets");
  expect(hasHeader(onlyDev, "Dev")).toBe(true);
  expect(hasHeader(onlyDev, "Review")).toBe(false);
  expect(hasHeader(onlyDev, "Cycle")).toBe(false);
  expectAligned(onlyDev);
});

it("keeps a column whose only value is zero", () => {
  const html = render([flow({ devDays: 0 })], "tickets");
  expect(hasHeader(html, "Dev")).toBe(true);
  expect(html).toContain("less than a day");
  expectAligned(html);

  const estimate = render([flow({ estimate: 0 })], "days");
  expect(hasHeader(estimate, "Estimate")).toBe(true);
  expect(estimate).toContain(">0d<");
  expectAligned(estimate);
});

it("leaves only Ticket, Finished and Person when every value column is empty", () => {
  const names = new Map([[1, "Neutral Person"]]);
  const html = render([flow(), flow({ key: "A-2" })], "days", names);
  for (const head of ["Estimate", "Dev", "Review", "Cycle"]) expect(hasHeader(html, head)).toBe(false);
  expect(hasHeader(html, "Ticket")).toBe(true);
  expect(hasHeader(html, "Finished")).toBe(true);
  expect(hasHeader(html, "Person")).toBe(true);
  expect(html.match(/<th[\s>]/g)?.length).toBe(3);
  expectAligned(html);
});

it("renders no value columns and does not crash with no tickets", () => {
  const html = render([], "days");
  for (const head of ["Estimate", "Dev", "Review", "Cycle"]) expect(hasHeader(html, head)).toBe(false);
  expect(html.match(/<th[\s>]/g)?.length).toBe(2);
});

import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { FollowUp } from "@/app/meetings/follow-up";
import { MeetingTable, type Row } from "@/app/meetings/meeting-table";
import { NewMeetingButton } from "@/app/meetings/new-meeting-dialog";
import { Board } from "@/app/presence/board";
import type { Day, Person } from "@/app/presence/cells";
import { RangeForm } from "@/app/presence/range-form";
import { Totals } from "@/app/presence/totals";
import { ConnectionCard } from "@/app/settings/card";
import { Dialog } from "@/components/dialog";

const env = vi.hoisted(() => ({ params: new URLSearchParams() }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: () => {}, replace: () => {} }),
  useSearchParams: () => env.params,
  usePathname: () => "/meetings",
}));
const store = vi.hoisted(() => ({ openTodos: vi.fn(), openQuestions: vi.fn(), openChanges: vi.fn() }));
vi.mock("@/lib/meetings/store", () => store);
vi.mock("@/app/meetings/actions", () => ({
  importMeeting: vi.fn(),
  createPoint: vi.fn(),
  removePoint: vi.fn(),
  tickPoint: vi.fn(),
}));
vi.mock("@/app/meetings/recorder", () => ({
  useRecorder: () => ({ id: null, status: "idle" }),
  record: vi.fn(),
  sendFile: vi.fn(),
}));
vi.mock("@/app/presence/actions", () => ({ bookRange: vi.fn(), markOfficeToday: vi.fn(), paint: vi.fn() }));

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
const count = (html: string, s: string) => html.split(s).length - 1;

function meeting(over: Partial<Row> & Pick<Row, "id">): Row {
  return { title: "Sprint retro", kind: "retro", day: "2026-12-20", seconds: 3725, next: "", ...over };
}

const members: Person[] = [
  { id: 1, name: "Dana Cohen" },
  { id: 2, name: "Omer Levi" },
];

function day(d: string, over: Partial<Day> = {}): Day {
  return {
    day: d,
    num: Number(d.slice(8)),
    initial: "M",
    long: d,
    working: true,
    holiday: null,
    label: null,
    today: d === "2026-12-10",
    ...over,
  };
}
const days = [day("2026-12-09"), day("2026-12-10"), day("2026-12-11", { working: false })];

describe("Dialog", () => {
  const html = (keepMounted?: boolean) => {
    const inside = createElement("p", null, "Inside");
    return renderToStaticMarkup(
      createElement(Dialog, { open: false, onClose: () => {}, title: "Hidden", keepMounted }, inside),
    );
  };

  it("leaves its children out while closed, unless keepMounted keeps them", () => {
    expect(html()).not.toContain("Inside");
    expect(html(true)).toContain("Inside");
  });
});

describe("ConnectionCard", () => {
  it("keeps its form mounted while closed, so a sync still running is not lost", () => {
    const html = renderToStaticMarkup(
      createElement(ConnectionCard, { name: "Jira", connected: true }, createElement("p", null, "INSIDE")),
    );
    expect(html).toContain("INSIDE");
  });
});

describe("MeetingTable", () => {
  it("has the five headers, a link to each meeting, its length and what is next", () => {
    const rows = [meeting({ id: 7, next: "summary" })];
    const out = renderToStaticMarkup(createElement(MeetingTable, { rows }));
    for (const h of ["Name", "Kind", "Date", "Length", "What is next"]) {
      expect(out).toContain(`>${h}</th>`);
    }
    expect(out).toContain('href="/meetings/7"');
    expect(out).toContain("1 h 2 min");
    expect(out).toContain("Ready for a summary");
  });

  it("lists only the chosen kind, and every kind for an unknown one", () => {
    const rows = [meeting({ id: 1 }), meeting({ id: 2, kind: "planning" }), meeting({ id: 3 })];
    env.params = new URLSearchParams("kind=retro");
    const retro = renderToStaticMarkup(createElement(MeetingTable, { rows }));
    expect(retro).toContain('href="/meetings/1"');
    expect(retro).not.toContain('href="/meetings/2"');
    expect(retro).toContain('href="/meetings/3"');

    env.params = new URLSearchParams("kind=zebra");
    const unknown = renderToStaticMarkup(createElement(MeetingTable, { rows }));
    expect(unknown).toContain('href="/meetings/2"');
    env.params = new URLSearchParams();
  });

  it("gives a filter button only to kinds that have meetings", () => {
    const rows = [meeting({ id: 1 }), meeting({ id: 2, kind: "planning" })];
    const out = renderToStaticMarkup(createElement(MeetingTable, { rows }));
    expect(out).toContain(">All</button>");
    expect(out).toContain(">Retro</button>");
    expect(out).toContain(">Planning</button>");
    expect(out).not.toContain("With other teams");
  });

  it("shows ten rows and a button for the rest", () => {
    const rows = Array.from({ length: 12 }, (_, i) => meeting({ id: i + 1, title: `Meeting ${i + 1}` }));
    const out = renderToStaticMarkup(createElement(MeetingTable, { rows }));
    expect(count(out, 'href="/meetings/')).toBe(10);
    expect(out).toContain("2 earlier");
  });
});

describe("FollowUp", () => {
  it("renders the empty state when nothing is open, and nothing without one", () => {
    store.openTodos.mockReturnValue([]);
    store.openQuestions.mockReturnValue([]);
    store.openChanges.mockReturnValue([]);
    const empty = createElement("p", null, "Nothing left open");
    const withEmpty = renderToStaticMarkup(createElement(FollowUp, { title: "For your next meeting", empty }));
    expect(withEmpty).toContain("Nothing left open");
    expect(renderToStaticMarkup(createElement(FollowUp, { title: "For your next meeting" }))).toBe("");
  });
});

describe("NewMeetingButton", () => {
  it("shows the button and the Record form while live", () => {
    const out = renderToStaticMarkup(createElement(NewMeetingButton, { live: true, today: "2026-12-10" }));
    expect(out).toContain("New meeting");
    expect(out).toContain("Record");
    expect(out).toContain("Choose a file");
    expect(out).not.toContain("Switch to your own data");
  });

  it("asks for your own data instead of the form while on sample data", () => {
    const out = renderToStaticMarkup(createElement(NewMeetingButton, { live: false, today: "2026-12-10" }));
    expect(out).toContain("New meeting");
    expect(out).toContain("Switch to your own data");
    expect(out).not.toContain("Choose a file");
  });
});

describe("Board", () => {
  it("renders one header with the month, the navigation and both buttons, and no folds", () => {
    const out = renderToStaticMarkup(
      createElement(Board, {
        mode: "live",
        title: "December 2026",
        nav: createElement("nav", null, "Month navigation"),
        days,
        members,
        entries: [],
        year: [],
        today: "2026-12-10",
      }),
    );
    expect(count(out, "<header")).toBe(1);
    expect(out).toContain("Month navigation");
    expect(out).toContain("Totals per person");
    expect(out).toContain("Book time off");
    expect(out).not.toContain("<details");
  });
});

describe("RangeForm and Totals", () => {
  it("has the person, status, dates and the booking button", () => {
    const out = renderToStaticMarkup(createElement(RangeForm, { members, today: "2026-12-10", onBook: () => {} }));
    for (const label of ["Person", "Status", "From", "To", "Book days"]) {
      expect(out).toContain(label);
    }
  });

  it("lists every member with unmarked days and the twelve-month line", () => {
    const out = renderToStaticMarkup(
      createElement(Totals, { month: "December 2026", days, members, cells: {}, year: [], today: "2026-12-10" }),
    );
    expect(out).toContain("Dana Cohen");
    expect(out).toContain("Omer Levi");
    expect(out).toContain("Unmarked");
    expect(out).toContain("December 2026 and the last 12 months");
  });
});

describe("stage D source", () => {
  it("keeps the header actions and dialogs in the board, and the table in the meetings page", () => {
    const page = read("../src/app/meetings/page.tsx");
    expect(page).toContain("NewMeetingButton");
    expect(page).toContain('label="Meetings"');
    expect(page).toContain('label: "Open items"');
    expect(page).not.toContain("MeetingItems");
    const board = read("../src/app/presence/board.tsx");
    expect(board).toContain('variant="drawer"');
    expect(board).toContain("keepMounted");
    expect(board).not.toContain("key={month}");
    // The board itself must not be keyed by month, or Previous and Next lose keyboard focus.
    expect(read("../src/app/presence/page.tsx")).not.toContain("key={month}");
  });
});

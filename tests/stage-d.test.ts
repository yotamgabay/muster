import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { ClearSearch, Filters, Kept } from "@/app/meetings/filters";
import { FollowUp } from "@/app/meetings/follow-up";
import { Library, type Row } from "@/app/meetings/library";
import { NewMeetingButton } from "@/app/meetings/new-meeting-dialog";
import { Board } from "@/app/presence/board";
import type { Day, Person } from "@/app/presence/cells";
import { RangeForm } from "@/app/presence/range-form";
import { Totals } from "@/app/presence/totals";
import { ConnectionCard } from "@/app/settings/card";
import { Dialog } from "@/components/dialog";
import { en } from "@/strings/en";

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
/** What the page passes to the board in English. */
const i18n = { presence: en.presence, notMarked: en.notMarked, locale: "en-GB" };
const count = (html: string, s: string) => html.split(s).length - 1;

function meeting(over: Partial<Row> & Pick<Row, "id">): Row {
  return {
    title: "Sprint retro",
    kind: "retro",
    day: "2026-12-20",
    seconds: 3725,
    next: "",
    people: [],
    time: "",
    speakers: [],
    counts: { todo: 0, decision: 0, question: 0 },
    toCheck: 0,
    toName: 0,
    strip: [],
    ...over,
  };
}
/** The library as the page draws it. Filters is drawn by the page, above it. */
const library = (rows: Row[]) =>
  renderToStaticMarkup(createElement(Library, { rows, today: "2026-12-20", lang: "en" }));
const filtersOf = (rows: Row[], chips: Person[] = []) =>
  renderToStaticMarkup(createElement(Filters, { rows, members: chips }));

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
      createElement(
        ConnectionCard,
        { name: "Jira", summary: "", connected: true, labels: { connect: "", disconnect: "", manage: "Manage" } },
        createElement("p", null, "INSIDE"),
      ),
    );
    expect(html).toContain("INSIDE");
  });
});

describe("Library", () => {
  it("has a link to each meeting, its length and what it waits for", () => {
    const out = library([meeting({ id: 7, next: "summary" })]);
    expect(out).toContain('href="/meetings/7"');
    expect(out).toContain("62 min");
    expect(out).toContain("Ready for a summary");
  });

  it("lists only the chosen kind, and every kind for an unknown one", () => {
    const rows = [meeting({ id: 1 }), meeting({ id: 2, kind: "planning" }), meeting({ id: 3 })];
    env.params = new URLSearchParams("kind=retro");
    const retro = library(rows);
    expect(retro).toContain('href="/meetings/1"');
    expect(retro).not.toContain('href="/meetings/2"');
    expect(retro).toContain('href="/meetings/3"');

    env.params = new URLSearchParams("kind=zebra");
    const unknown = library(rows);
    expect(unknown).toContain('href="/meetings/2"');
    env.params = new URLSearchParams();
  });

  it("gives a filter button only to kinds that have meetings", () => {
    const rows = [meeting({ id: 1 }), meeting({ id: 2, kind: "planning" })];
    const out = filtersOf(rows);
    expect(out).toContain(">All</button>");
    expect(out).toContain(">Retro</button>");
    expect(out).toContain(">Planning</button>");
    expect(out).not.toContain("With other teams");
  });

  it("shows ten rows and a button for the rest", () => {
    const rows = Array.from({ length: 12 }, (_, i) => meeting({ id: i + 1, title: `Meeting ${i + 1}` }));
    const out = library(rows);
    expect(count(out, 'href="/meetings/')).toBe(10);
    expect(out).toContain("2 earlier");
  });

  it("says no length for a meeting without one", () => {
    expect(library([meeting({ id: 7, seconds: 0 })])).not.toMatch(/\d (min|sec)/);
  });
});

describe("Library by people", () => {
  const rows = [
    meeting({ id: 1, people: [1] }),
    meeting({ id: 2, kind: "planning", people: [2] }),
    meeting({ id: 3, people: [1, 2] }),
  ];
  const chips = [
    { id: 1, name: "Dana Cohen" },
    { id: 2, name: "Omer Levi" },
  ];
  const ids = (out: string) => [...out.matchAll(/href="\/meetings\/(\d+)"/g)].map((m) => Number(m[1]));
  const show = (query: string) => {
    env.params = new URLSearchParams(query);
    try {
      return filtersOf(rows, chips) + library(rows);
    } finally {
      env.params = new URLSearchParams();
    }
  };

  it("lists the meetings with any chosen person, and with each of them for two", () => {
    expect(ids(show("who=1"))).toEqual([1, 3]);
    expect(ids(show("who=1&who=2"))).toEqual([1, 2, 3]);
  });
  it("combines the people with the kind", () => {
    expect(ids(show("who=1&kind=retro"))).toEqual([1, 3]);
    expect(ids(show("who=2&kind=planning"))).toEqual([2]);
  });
  it("shows everything for an unknown or non-numeric person", () => {
    expect(ids(show("who=999&who=zebra"))).toEqual([1, 2, 3]);
  });
  it("marks the chosen people as pressed, and has no People row without members", () => {
    const out = show("who=2");
    expect(out).toContain('aria-label="People"');
    expect(out).toMatch(/aria-pressed="true"[^>]*><bdi>Omer Levi<\/bdi>/);
    expect(out).toMatch(/aria-pressed="false"[^>]*><bdi>Dana Cohen<\/bdi>/);
    expect(filtersOf(rows)).not.toContain('aria-label="People"');
  });
  it("says No meetings, with the filters still there, when nothing matches", () => {
    const out = show("kind=planning&who=1");
    expect(out).toContain("No meetings");
    expect(out).not.toContain('href="/meetings/');
    expect(out).toContain('aria-label="People"');
    expect(out).toContain(">Planning</button>");
  });
});

describe("search keeps the filters", () => {
  it("carries the kind and people in the search form, and Clear keeps them", () => {
    env.params = new URLSearchParams("q=x&kind=retro&who=1&who=2");
    try {
      const kept = renderToStaticMarkup(createElement(Kept));
      expect(kept).toContain('name="kind" value="retro"');
      expect(kept).toContain('name="who" value="1"');
      expect(kept).toContain('name="who" value="2"');
      expect(renderToStaticMarkup(createElement(ClearSearch))).toContain(
        'href="/meetings?kind=retro&amp;who=1&amp;who=2"',
      );
    } finally {
      env.params = new URLSearchParams();
    }
    expect(renderToStaticMarkup(createElement(ClearSearch))).toContain('href="/meetings"');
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
    const out = renderToStaticMarkup(createElement(NewMeetingButton, { live: true, today: "2026-12-10", members }));
    expect(out).toContain("New meeting");
    expect(out).toContain("Record");
    expect(out).toContain("Choose a file");
    expect(out).not.toContain("Switch to your own data");
  });

  it("asks for your own data instead of the form while on sample data", () => {
    const out = renderToStaticMarkup(createElement(NewMeetingButton, { live: false, today: "2026-12-10", members }));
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
        ...i18n,
      }),
    );
    expect(count(out, "<header")).toBe(1);
    expect(out).toContain("Month navigation");
    expect(out).toContain("Totals per person");
    expect(out).toContain("Book time off");
    expect(out).not.toContain("<details");
  });

  it("shows today and days off in the grid itself, with no text key", () => {
    const week = [day("2026-12-10", { today: true }), day("2026-12-11", { working: false, today: false })];
    const out = renderToStaticMarkup(
      createElement(Board, {
        mode: "live",
        title: "December 2026",
        nav: createElement("nav", null, "Month navigation"),
        days: week,
        members,
        entries: [],
        year: [],
        today: "2026-12-10",
        ...i18n,
      }),
    );
    expect(out).not.toContain("Shaded columns");
    expect(out).not.toContain("outlined column");
    // Today: the header carries data-today and its day number is a brand chip.
    expect(out).toMatch(/<th[^>]*data-today[^>]*>(?:(?!<\/th>)[\s\S])*?bg-brand/);
    expect(out).toMatch(/<td class="[^"]*border-brand[^"]*"/);
    // A day off: its header and cells are shaded.
    expect(out).toMatch(/<th[^>]*bg-sunk/);
    expect(out).toMatch(/<td class="[^"]*bg-sunk/);
  });

  it("explains no keys in text, and keeps them on the brushes and the grid", () => {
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
        ...i18n,
      }),
    );
    expect(out).not.toContain("Pick a brush");
    expect(out).not.toContain("arrows move");
    for (const key of ["O", "R", "V", "S", "L"]) {
      expect(out).toContain(`title="Key: ${key}"`);
    }
    expect(out).toContain('title="Key: Backspace"');
    expect(out).toContain("⌫");
    expect(out).toContain('aria-keyshortcuts="O R V S L Backspace Delete"');
  });
});

describe("RangeForm and Totals", () => {
  it("has the person, status, dates and the booking button", () => {
    const out = renderToStaticMarkup(
      createElement(RangeForm, { members, today: "2026-12-10", onBook: () => {}, ...i18n, words: en.presencePage }),
    );
    for (const label of ["Person", "Status", "From", "To", "Book days"]) {
      expect(out).toContain(label);
    }
  });

  it("lists every member with unmarked days and the twelve-month line", () => {
    const out = renderToStaticMarkup(
      createElement(Totals, {
        month: "December 2026",
        days,
        members,
        cells: {},
        year: [],
        today: "2026-12-10",
        ...i18n,
        words: en.presencePage,
      }),
    );
    expect(out).toContain("Dana Cohen");
    expect(out).toContain("Omer Levi");
    expect(out).toContain("Unmarked");
    expect(out).toContain("December 2026 and the last 12 months");
  });
});

describe("stage D source", () => {
  it("keeps the header actions and dialogs in the board, and the library in the meetings page", () => {
    const page = read("../src/app/meetings/page.tsx");
    expect(page).toContain("NewMeetingButton");
    expect(page).toContain("<Library");
    expect(page).toContain("{t.openItems}</summary>");
    expect(page).not.toContain("MeetingItems");
    const board = read("../src/app/presence/board.tsx");
    expect(board).toContain('variant="drawer"');
    expect(board).toContain("keepMounted");
    expect(board).not.toContain("key={month}");
    // The board itself must not be keyed by month, or Previous and Next lose keyboard focus.
    expect(read("../src/app/presence/page.tsx")).not.toContain("key={month}");
  });
});

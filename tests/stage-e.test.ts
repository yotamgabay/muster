import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { ConfirmDelete, MemberForm, TeamList } from "@/app/team/manage/team-list";
import { PersonSummary, type TeamRowView, TeamTable } from "@/app/team/team-table";
import { Dialog } from "@/components/dialog";
import { DialogButton } from "@/components/dialog-button";
import type { DirectoryUser, Member } from "@/lib/types";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: () => {}, replace: () => {} }),
  usePathname: () => "/team",
}));
vi.mock("@/app/team/actions", () => ({
  addFromJira: vi.fn(),
  linkAccount: vi.fn(),
  removeMember: vi.fn(),
  setActive: vi.fn(),
  submitMember: vi.fn(),
}));

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
const count = (html: string, s: string) => html.split(s).length - 1;

const dana: TeamRowView = {
  id: 1,
  name: "Dana Cohen",
  role: "Backend",
  status: "office",
  doing: [
    { key: "ENG-1", summary: "Fix login" },
    { key: "ENG-2", summary: "Write docs" },
  ],
  usual: "A task usually takes 2 days",
  notes: 2,
};
const twins: TeamRowView = {
  id: 3,
  name: "Noa Biton",
  role: "QA",
  status: null,
  doing: [
    { key: "ENG-5", summary: "Fix tests" },
    { key: "ENG-6", summary: "Fix tests" },
  ],
  usual: "",
  notes: 0,
};
const omer: TeamRowView = {
  id: 2,
  name: "Omer Levi",
  role: "",
  status: null,
  doing: [],
  usual: "No finished tasks in 30 days",
  notes: 0,
};
const rows: TeamRowView[] = [dana, omer];

describe("TeamTable", () => {
  it("renders one row per person with role, presence, doing, usual time and notes", () => {
    const out = renderToStaticMarkup(createElement(TeamTable, { rows, hasWork: true }));
    expect(count(out, "<tbody")).toBe(1);
    for (const h of ["Person", "Role", "Today", "1:1 notes"]) {
      expect(out).toContain(`>${h}</th>`);
    }
    // Headers that carry a source mark: the text is followed by the svg, not the closing tag.
    expect(out).toContain('Doing<span class="whitespace-nowrap">\u2060<svg');
    expect(out).toContain('Usual ticket time<span class="whitespace-nowrap">\u2060<svg');
    expect(out).toContain("Dana Cohen");
    expect(out).toContain("Backend");
    expect(out).toContain("Office");
    expect(out).toContain("Fix login");
    expect(out).toContain("Nothing in progress");
    expect(out).toContain("A task usually takes 2 days");
    expect(out).toContain("2 notes");
    expect(count(out, "<tr")).toBe(3);
  });

  it("drops the Doing and Usual columns when there is no work data", () => {
    const out = renderToStaticMarkup(createElement(TeamTable, { rows, hasWork: false }));
    expect(out).toContain("Dana Cohen");
    expect(out).not.toContain(">Doing<");
    expect(out).not.toContain(">Usual ticket time<");
    expect(out).not.toContain("Fix login");
  });

  it("keeps every table row on one line", () => {
    const out = renderToStaticMarkup(createElement(TeamTable, { rows, hasWork: true }));
    expect(out).toContain("w-full whitespace-nowrap text-left");
  });

  it("cuts names and roles with an ellipsis and keeps the full text in a hover title", () => {
    const out = renderToStaticMarkup(createElement(TeamTable, { rows, hasWork: true }));
    expect(out).toContain('<bdi class="block max-w-[12rem] truncate" title="Dana Cohen">');
    expect(out).toContain('<span class="block max-w-[11rem] truncate" title="Backend">');
  });

  it("sizes the table and the Doing column for the data shown", () => {
    const withWork = renderToStaticMarkup(createElement(TeamTable, { rows, hasWork: true }));
    expect(withWork).toContain("min-w-[56rem]");
    expect(withWork).toContain('<td class="w-full max-w-0 px-4 py-3">');
    const without = renderToStaticMarkup(createElement(TeamTable, { rows, hasWork: false }));
    expect(without).toContain("min-w-[36rem]");
    expect(without).not.toContain("min-w-[56rem]");
  });

  it("drops the words 'A ticket usually takes' from the usual time in the table", () => {
    const row = { ...dana, usual: "A ticket usually takes 2.3 days (only 3 finished)" };
    const out = renderToStaticMarkup(createElement(TeamTable, { rows: [row], hasWork: true }));
    expect(out).toContain("2.3 days (only 3 finished)");
    expect(out).not.toContain("A ticket usually takes");
  });

  it("drops the 1:1 notes column when nobody shown has open notes", () => {
    const out = renderToStaticMarkup(createElement(TeamTable, { rows: [omer], hasWork: true }));
    expect(out).not.toContain("1:1 notes");
    // "<th " with the space, so that <thead> is not counted as a header cell.
    expect(count(out, "<th ")).toBe(count(out, "<td"));
  });

  it("keeps the 1:1 notes column with a cell per row when someone has notes", () => {
    const out = renderToStaticMarkup(createElement(TeamTable, { rows: [dana, omer], hasWork: true }));
    expect(out).toContain("1:1 notes");
    expect(out).toContain("2 notes");
    const headers = count(out, "<th ");
    expect(count(out, "<tr")).toBe(3);
    const body = out.split("<tbody")[1] ?? "";
    expect(body).not.toBe("");
    for (const cells of body.split("<tr").slice(1)) {
      expect(count(cells, "<td")).toBe(headers);
    }
  });
});

describe("PersonSummary", () => {
  it("shows the usual time as a figure with its label and the Jira mark, and a Too few chip", () => {
    const row = { ...dana, usual: "A ticket usually takes 2.3 days (only 3 finished)", days: 2.3, few: 3 };
    const out = renderToStaticMarkup(createElement(PersonSummary, { row, hasWork: true }));
    expect(out).toContain("2.3 days");
    expect(out).toContain("Usual ticket time");
    expect(out).toContain('Usual ticket time<span class="whitespace-nowrap">\u2060<svg');
    expect(count(out, "Usual ticket time")).toBe(1);
    expect(out).not.toContain("usually takes");
    expect(out).toMatch(/title="Only 3, too few to judge"[^>]*>Too few<\/span>/);
  });

  it("has no Too few chip when few is null", () => {
    const row = { ...dana, usual: "A ticket usually takes 2.3 days", days: 2.3, few: null };
    const out = renderToStaticMarkup(createElement(PersonSummary, { row, hasWork: true }));
    expect(out).toContain("2.3 days");
    expect(out).not.toContain("Too few");
  });

  it("shows a dash with the usual text only as a hover title when there are no finished tickets", () => {
    const row = { ...omer, usual: "No finished tickets in 30 days", days: null };
    const out = renderToStaticMarkup(createElement(PersonSummary, { row, hasWork: true }));
    expect(out).toContain('title="No finished tickets in 30 days"');
    expect(out).not.toContain(">No finished tickets in 30 days<");
    expect(out).toContain(">–<");
  });

  it("shows no note sentence when there are no notes, but keeps the initials and the page link", () => {
    const out = renderToStaticMarkup(createElement(PersonSummary, { row: omer, hasWork: true }));
    expect(out).not.toContain("for 1:1");
    expect(out).toContain(">OL</span>");
    expect(out).toContain("Open their page");
  });

  it("shows the note count for 1:1 in the singular and the plural", () => {
    const two = renderToStaticMarkup(createElement(PersonSummary, { row: { ...dana, notes: 2 }, hasWork: true }));
    expect(two).toContain("2 notes for 1:1");
    const one = renderToStaticMarkup(createElement(PersonSummary, { row: { ...dana, notes: 1 }, hasWork: true }));
    expect(one).toContain("1 note for 1:1");
  });

  it("links to the person's page and lists every item in progress", () => {
    const out = renderToStaticMarkup(createElement(PersonSummary, { row: dana, hasWork: true }));
    expect(out).toContain('href="/people/1"');
    expect(out).toContain("Open their page");
    expect(out).toContain("Fix login");
    expect(out).toContain("Write docs");
  });

  it("lists both tasks when two share a title", () => {
    const out = renderToStaticMarkup(createElement(PersonSummary, { row: twins, hasWork: true }));
    expect(count(out, "Fix tests")).toBe(2);
  });

  it("drops the Today column and the drawer's presence when showToday is off", () => {
    const table = renderToStaticMarkup(createElement(TeamTable, { rows: [omer], hasWork: false, showToday: false }));
    expect(table).not.toContain(">Today</th>");
    expect(table).not.toContain("Not marked");
    expect(table).toContain("Omer Levi");
    expect(table).not.toContain("1:1 notes");
    const drawer = renderToStaticMarkup(createElement(PersonSummary, { row: omer, hasWork: false, showToday: false }));
    expect(drawer).not.toContain("Not marked");
    expect(drawer).toContain(">OL</span>");
    expect(renderToStaticMarkup(createElement(PersonSummary, { row: omer, hasWork: false }))).toContain("Not marked");
  });

  it("shows the name once, as the drawer title, with the initials and role below it", () => {
    const out = renderToStaticMarkup(
      createElement(
        Dialog,
        { open: true, onClose: () => {}, title: dana.name, variant: "drawer" },
        createElement(PersonSummary, { row: dana, hasWork: true }),
      ),
    );
    expect(count(out, "Dana Cohen")).toBe(1);
    const id = /aria-labelledby="([^"]+)"/.exec(out)?.[1] ?? "";
    expect(id).not.toBe("");
    const start = out.indexOf(`<h2 id="${id}"`);
    expect(start).toBeGreaterThan(-1);
    expect(out.slice(start, out.indexOf("</h2>", start))).toContain("Dana Cohen");
    expect(out).toContain(">DC</span>");
    expect(out).toContain(">Backend</p>");
  });

  it("passes the person's name as the drawer title on the Team page", () => {
    expect(read("../src/app/team/team-table.tsx")).toContain('title={shown?.name ?? ""}');
  });

  it("says No role set when the role is missing", () => {
    const out = renderToStaticMarkup(createElement(PersonSummary, { row: omer, hasWork: false }));
    expect(out).toContain("No role set");
    expect(out).not.toContain("for 1:1");
  });
});

describe("TeamList embedded", () => {
  const members: Member[] = [
    {
      id: 1,
      name: "Dana Cohen",
      role: "Backend",
      groupName: "",
      focus: 100,
      jiraAccountId: null,
      githubLogin: null,
      active: true,
    },
    {
      id: 2,
      name: "Omer Levi",
      role: "QA",
      groupName: "",
      focus: 80,
      jiraAccountId: null,
      githubLogin: null,
      active: false,
    },
  ];
  const directory: DirectoryUser[] = [{ source: "jira", id: "acc-9", name: "Priya Shah" }];

  it("renders without a page header, with Add member, members, Inactive and Add from Jira", () => {
    const out = renderToStaticMarkup(createElement(TeamList, { members, directory, mode: "live", embedded: true }));
    expect(out).not.toContain("<header");
    expect(out).toContain("Add member");
    expect(out).toContain("Dana Cohen");
    expect(out).toContain("Omer Levi");
    expect(out).toContain("Inactive");
    expect(out).toContain("Add from Jira");
    expect(out).toContain("Priya Shah");
    expect(out).not.toContain("Who is on the team");
    expect(out.slice(0, out.indexOf("Add member"))).not.toContain("<p");
  });

  it("has no explaining sentence on the page", () => {
    const out = renderToStaticMarkup(createElement(TeamList, { members, directory, mode: "live" }));
    expect(out).not.toContain("Who is on the team");
    expect(out).toContain("Manage team");
    expect(out).toContain("Add member");
  });

  it("shows Inactive without a note", () => {
    for (const embedded of [true, false]) {
      const out = renderToStaticMarkup(createElement(TeamList, { members, directory, mode: "live", embedded }));
      expect(out).toContain("Inactive");
      expect(out).toContain("Omer Levi");
      expect(out).not.toContain("Hidden from presence and planning");
      expect(out).not.toContain("Their history is kept");
    }
  });

  it("shows an empty team with a link and no sentence", () => {
    for (const embedded of [true, false]) {
      const out = renderToStaticMarkup(createElement(TeamList, { members: [], directory: [], mode: "live", embedded }));
      expect(out).toContain("No one on the team yet");
      expect(out).toContain('href="/settings"');
      expect(out).toContain("Connect Jira in Settings");
      expect(out).toContain("Add member");
      expect(out).not.toContain("to add people from it");
      expect(out).not.toContain("by hand");
    }
  });

  it("shows no active members with a link and no sentence", () => {
    const inactiveOnly = members.filter((m) => !m.active);
    const out = renderToStaticMarkup(createElement(TeamList, { members: inactiveOnly, directory: [], mode: "live" }));
    expect(out).toContain("No active members");
    expect(out).toContain('href="/settings"');
    expect(out).not.toContain("to add people from it");
    expect(out).not.toContain("by hand");
    expect(out).not.toContain("Hidden from presence and planning");
    expect(out).not.toContain("Their history is kept");
  });

  it("leaves out the Settings link when Jira accounts exist", () => {
    const out = renderToStaticMarkup(createElement(TeamList, { members: [], directory, mode: "live" }));
    expect(out).toContain("No one on the team yet");
    expect(out).toContain("Add from Jira");
    expect(out).not.toContain('href="/settings"');
  });

  it("shows Add from Jira without a note", () => {
    for (const embedded of [true, false]) {
      const out = renderToStaticMarkup(createElement(TeamList, { members, directory, mode: "live", embedded }));
      expect(out).toContain("Priya Shah");
      expect(out).toContain('type="checkbox"');
      expect(out).toContain("to the team");
      expect(out).not.toContain("People seen in your Jira projects");
      expect(out).not.toContain("not on the team yet.");
      const from = out.indexOf(">Add from Jira</h2>");
      expect(from).toBeGreaterThan(-1);
      expect(out.slice(from, out.indexOf("<form", from))).not.toContain("<p");
    }
  });
});

describe("MemberForm", () => {
  const explaining = [
    "Optional.",
    "Pick a name",
    "Type an account ID",
    "Names appear here",
    "Pick a login",
    "Type a login",
    "Only used until there is enough history",
  ];
  const labels = ["Name", "Role", "Group", "Jira account", "GitHub login", "Focus %"];
  const props = { groups: [], pending: false, error: null, onSave: () => {}, onCancel: () => {} };

  it("shows no sentence under any field when there is no directory data", () => {
    const out = renderToStaticMarkup(createElement(MemberForm, { ...props, directory: [] }));
    expect(out).not.toContain("<p");
    for (const s of explaining) expect(out).not.toContain(s);
    for (const l of labels) expect(out).toContain(l);
    expect(out).toContain('placeholder="Account ID"');
    expect(out).toContain('aria-label="What Focus % means"');
    expect(out).toMatch(
      /<span id="[^"]+" popover="auto"[^>]*>Share of a day for sprint work\. Used until there is enough history\.<\/span>/,
    );
  });

  it("shows no sentence and no Jira placeholder when editing a member with directory accounts", () => {
    const member: Member = {
      id: 7,
      name: "Dana Cohen",
      role: "Backend",
      groupName: "Core",
      focus: 80,
      jiraAccountId: "acc-9",
      githubLogin: "dana",
      active: true,
    };
    const directory: DirectoryUser[] = [
      { source: "jira", id: "acc-9", name: "Priya Shah" },
      { source: "github", id: "dana", name: "Dana Cohen" },
    ];
    const out = renderToStaticMarkup(createElement(MemberForm, { ...props, directory, member }));
    expect(out).not.toContain("<p");
    for (const s of explaining) expect(out).not.toContain(s);
    for (const l of labels) expect(out).toContain(l);
    expect(out).not.toContain('placeholder="Account ID"');
    expect(out).toContain("Save changes");
  });
});

describe("ConfirmDelete", () => {
  const confirm = (stored?: { presence: number; notes: number; voice: boolean }) =>
    renderToStaticMarkup(
      createElement(ConfirmDelete, { name: "Dana", stored, pending: false, onConfirm: () => {}, onCancel: () => {} }),
    );

  it("shows no explaining sentence", () => {
    const out = confirm({ presence: 12, notes: 3, voice: true });
    for (const s of ["presence history", "cannot be undone", "deactivate them"]) expect(out).not.toContain(s);
  });

  it("lists what goes with the person as chips", () => {
    const out = confirm({ presence: 12, notes: 3, voice: true });
    expect(out).toContain("Presence: 12 days");
    expect(out).toContain("1:1 notes: 3");
    expect(out).toContain("Remembered voice");
    expect(out).toContain('aria-label="Deleted with them"');
  });

  it("says one day in the singular", () => {
    expect(confirm({ presence: 1, notes: 0, voice: false })).toContain("Presence: 1 day<");
  });

  it("shows no list, but the question and both buttons, when nothing is stored", () => {
    for (const stored of [undefined, { presence: 0, notes: 0, voice: false }]) {
      const out = confirm(stored);
      expect(out).not.toContain("<ul");
      expect(out).toContain("Delete Dana?");
      expect(out).toContain("Cancel");
      expect(count(out, "<button")).toBe(2);
    }
  });

  it("keeps the alert dialog role", () => {
    const out = confirm();
    expect(out).toContain('role="alertdialog"');
    expect(out).toContain('aria-label="Delete Dana"');
  });
});

describe("Manage team data", () => {
  it("passes the stored counts to the list on both pages", () => {
    expect(read("../src/app/team/manage/page.tsx")).toContain("stored={storedByMember()}");
    expect(read("../src/app/team/page.tsx")).toContain("stored={storedByMember()}");
  });
});

describe("DialogButton", () => {
  it("shows its label and leaves the children out while closed", () => {
    const out = renderToStaticMarkup(
      createElement(DialogButton, { label: "Open me", title: "Hidden" }, createElement("p", null, "Secret body")),
    );
    expect(out).toContain("Open me");
    expect(out).not.toContain("Secret body");
  });
});

describe("stage E source", () => {
  it("moves the planner's secondary content into header dialogs", () => {
    const page = read("../src/app/planner/page.tsx");
    expect(page).not.toContain("<Fold");
    expect(page).toContain('label="Change dates"');
    expect(page).toContain('"Ticket sizes"');
    expect(page).toContain('label="The numbers"');
    expect(page).toContain("Initials");
  });

  it("says each per-person figure once on the Sprint page", () => {
    const page = read("../src/app/planner/page.tsx");
    expect(page.split("rows.map").length - 1).toBe(1);
    expect(page).not.toContain("{m.assigned} assigned");
    expect(page).not.toContain("no estimate");
    expect(page).toContain("The team should finish");
    expect(page).toContain("so there is no team range.");
  });

  it("closes the planner dialog after choosing a sprint or comparing dates", () => {
    expect(read("../src/app/planner/range-form.tsx")).toContain('closest("dialog")?.close()');
  });

  it("opens Manage team in a dialog on the Team page, not a link", () => {
    const page = read("../src/app/team/page.tsx");
    expect(page).toContain('label="Manage team"');
    expect(page).toContain('variant="wide"');
    expect(page).not.toContain('href="/team/manage"');
  });

  it("has no folds on the person and delivery pages", () => {
    expect(read("../src/app/people/[id]/page.tsx")).not.toContain("<Fold");
    expect(read("../src/app/flow/page.tsx")).not.toContain("<Fold");
  });

  it("says Jira times a ticket with no linked pull request on the delivery page", () => {
    const page = read("../src/app/flow/page.tsx").replace(/\s+/g, " ");
    expect(page).toContain(
      "With no linked pull request, Dev ends at the first move into a review status, and Review at Done.",
    );
  });

  it("shows initials beside each person in standup, planner and delivery times", () => {
    for (const path of ["../src/app/standup/page.tsx", "../src/app/planner/page.tsx", "../src/app/flow/page.tsx"]) {
      expect(read(path)).toContain("<Initials");
    }
  });

  it("leaves dialogs out of the main column width rule", () => {
    expect(read("../src/app/globals.css")).toContain("main > :not(dialog, [data-shlomi])");
  });

  it("shows no old pictures in the README until they are retaken", () => {
    const readme = read("../README.md");
    expect(readme).not.toContain("<picture");
    expect(readme).not.toContain("docs/team-light.png");
    expect(readme).not.toContain("docs/today-light.png");
    expect(readme).not.toContain("a card for each person");
  });
});

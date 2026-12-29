import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { ConfirmDelete, MemberForm, TeamList } from "@/app/team/manage/team-list";
import { DialogButton } from "@/components/dialog-button";
import type { DirectoryUser, Member } from "@/lib/types";
import { en } from "@/strings/en";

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
  it("opens Manage team in a dialog on the Team page, not a link", () => {
    const page = read("../src/app/team/page.tsx");
    expect(page).toContain("label={t.manage}");
    expect(page).toContain('variant="wide"');
    expect(page).not.toContain('href="/team/manage"');
  });

  it("has no folds on the person and delivery pages", () => {
    expect(read("../src/app/people/[id]/page.tsx")).not.toContain("<Fold");
    expect(read("../src/app/flow/page.tsx")).not.toContain("<Fold");
  });

  it("says Jira times a ticket with no linked pull request on the delivery page", () => {
    // The sentence is one of the delivery page's measured-how rules, kept in the English strings.
    expect(en.delivery.measureRules.join(" ")).toContain(
      "With no linked pull request, Dev ends at the first move into a review status, and Review at Done.",
    );
  });

  it("shows initials beside each person in standup and delivery times", () => {
    for (const path of ["../src/app/standup/page.tsx", "../src/app/flow/page.tsx"]) {
      expect(read(path)).toContain("<Initials");
    }
  });

  it("leaves dialogs out of the main column width rule", () => {
    expect(read("../src/app/globals.css")).toContain("main > :not(dialog, [data-shlomi])");
  });
});

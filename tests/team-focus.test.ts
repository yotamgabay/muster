import type { ReactElement } from "react";
import { afterEach, expect, it, vi } from "vitest";
import { linkAccount, setActive } from "@/app/team/actions";
import { ConfirmDelete, MemberForm, TeamList } from "@/app/team/manage/team-list";
import type { DirectoryUser, Member } from "@/lib/types";

// There is no DOM here, so TeamList is called by hand. Its state lives in its own slots, which the mocked hooks reuse.
const hooks = vi.hoisted(() => ({
  slots: [] as unknown[],
  cursor: 0,
  pending: false,
  effects: [] as (() => void)[],
}));
vi.mock("react", async (original) => ({
  ...(await original<typeof import("react")>()),
  useState: (init: unknown) => {
    const slots = hooks.slots;
    const i = hooks.cursor++;
    if (!(i in slots)) slots[i] = init;
    const set = (v: unknown) => {
      slots[i] = typeof v === "function" ? (v as (prev: unknown) => unknown)(slots[i]) : v;
    };
    return [slots[i], set];
  },
  useRef: (init: unknown) => {
    const slots = hooks.slots;
    const i = hooks.cursor++;
    if (!(i in slots)) slots[i] = { current: init };
    return slots[i];
  },
  // A transition runs its callback at once.
  useTransition: () => [hooks.pending, (run: () => unknown) => run()],
  // Effects are kept, and run by the test once the screen is drawn.
  useEffect: (effect: () => void) => {
    hooks.effects.push(effect);
  },
}));
vi.mock("@/app/team/actions", () => ({
  addFromJira: vi.fn(),
  linkAccount: vi.fn(async () => ({ ok: true })),
  removeMember: vi.fn(async () => ({ ok: true })),
  setActive: vi.fn(async () => ({ ok: true })),
  submitMember: vi.fn(async () => ({ ok: true })),
}));

afterEach(() => {
  hooks.pending = false;
  vi.unstubAllGlobals();
});

type Ev = { currentTarget: { focus: () => void } };
type Props = {
  children?: unknown;
  member?: Member;
  autoFocus?: boolean;
  onClick?: (e: Ev) => void;
  onDelete?: (e: Ev) => void;
  onEdit?: () => void;
  onCancel?: () => void;
  onConfirm?: () => void;
  onSave?: (input: unknown) => void;
  [key: string]: unknown;
};
type El = { type: unknown; props: Props };

const ana: Member = {
  id: 1,
  name: "Ana",
  role: "",
  groupName: "",
  focus: 100,
  jiraAccountId: null,
  githubLogin: null,
  active: true,
};
const saved = { id: 1, name: "Ana", role: "", groupName: "", focus: 100, jiraAccountId: "", githubLogin: "" };
const settle = () => new Promise((done) => setTimeout(done, 0));

/** Every element in the tree, the root included. */
function elements(node: unknown): El[] {
  if (Array.isArray(node)) return node.flatMap(elements);
  if (typeof node !== "object" || node === null || !("props" in node)) return [];
  const el = node as El;
  return [el, ...elements(el.props.children)];
}

function find(tree: unknown, pred: (el: El) => boolean): El {
  const found = elements(tree).find(pred);
  if (found === undefined) throw new Error("element not drawn");
  return found;
}

/** The whole Manage team list, drawn as the page would draw it now. */
function team({
  members = [ana],
  directory = [],
}: {
  members?: Member[];
  directory?: DirectoryUser[];
} = {}): ReactElement {
  hooks.cursor = 0;
  hooks.effects = [];
  return TeamList({ members, directory, mode: "live", embedded: true });
}

const addButton = (tree: ReactElement) => find(tree, (el) => el.props.children === "Add member");
const summary = (tree: ReactElement) => find(tree, (el) => typeof el.props.onEdit === "function");
const confirm = (tree: ReactElement) => find(tree, (el) => el.type === ConfirmDelete);
const newForm = (tree: ReactElement) => find(tree, (el) => el.type === MemberForm && el.props.member === undefined);
const editForm = (tree: ReactElement) => find(tree, (el) => el.type === MemberForm && el.props.member !== undefined);

/** The row's summary, drawn on its own, so its Edit button can be found. */
function edit(tree: ReactElement): El {
  const drawn = (summary(tree).type as (props: Props) => ReactElement)(summary(tree).props);
  return find(drawn, (el) => el.props.children === "Edit");
}

const pressed = (focus: () => void): Ev => ({ currentTarget: { focus } });

/** The row's summary drawn on its own, so its buttons can be found. */
function drawnSummary(tree: ReactElement): ReactElement {
  const s = summary(tree);
  return (s.type as (props: Props) => ReactElement)(s.props);
}
const button = (tree: ReactElement, label: string): El => find(drawnSummary(tree), (el) => el.props.children === label);
const linkButton = (tree: ReactElement): El =>
  find(tree, (el) => Array.isArray(el.props.children) && el.props.children[0] === "Link ");

/** A page where focus has fallen to the body. The only element the fix looks for is the row's Edit button. */
function stubPage(focus: () => void): void {
  const body = {};
  vi.stubGlobal("document", {
    body,
    activeElement: body,
    querySelector: (selector: string) =>
      selector.includes('[data-member="1"]') && selector.includes("[data-edit]") ? { focus } : null,
  });
}

/** Runs the effects the last draw collected, as React does once the screen is committed. */
function commit(): void {
  for (const effect of hooks.effects) effect();
}

it("after Delete, then Cancel in the confirmation, focus goes back to Delete", () => {
  hooks.slots = [];
  const focus = vi.fn();
  summary(team()).props.onDelete?.(pressed(focus));
  confirm(team()).props.onCancel?.();
  expect(focus).toHaveBeenCalled();
});

it("after Add member, then Cancel in the form, focus goes back to Add member", () => {
  hooks.slots = [];
  const focus = vi.fn();
  addButton(team()).props.onClick?.(pressed(focus));
  newForm(team()).props.onCancel?.();
  expect(focus).toHaveBeenCalled();
});

it("after Add member, then Save in the form, focus goes back to Add member", async () => {
  hooks.slots = [];
  const focus = vi.fn();
  addButton(team()).props.onClick?.(pressed(focus));
  newForm(team()).props.onSave?.(saved);
  await settle();
  expect(focus).toHaveBeenCalled();
});

it("after Edit, then Cancel, Edit is drawn with autoFocus; on first draw it is not", () => {
  hooks.slots = [];
  expect(edit(team()).props.autoFocus).toBeFalsy();
  summary(team()).props.onEdit?.();
  editForm(team()).props.onCancel?.();
  expect(edit(team()).props.autoFocus).toBe(true);
});

it("after Edit, then Save, Edit is drawn with autoFocus", async () => {
  hooks.slots = [];
  summary(team()).props.onEdit?.();
  editForm(team()).props.onSave?.(saved);
  await settle();
  expect(edit(team()).props.autoFocus).toBe(true);
});

it("after Add member, Delete, Cancel the delete and Cancel the form, the last focus is on Add member", () => {
  hooks.slots = [];
  const log: string[] = [];
  addButton(team()).props.onClick?.(pressed(() => log.push("add")));
  summary(team()).props.onDelete?.(pressed(() => log.push("delete")));
  confirm(team()).props.onCancel?.();
  newForm(team()).props.onCancel?.();
  expect(log[log.length - 1]).toBe("add");
});

/** The member form drawn on its own, with the given pending state. */
function formWith(pending: boolean): ReactElement {
  hooks.slots = [];
  hooks.cursor = 0;
  return MemberForm({ directory: [], groups: [], pending, error: null, onSave: vi.fn(), onCancel: vi.fn() });
}

it("while saving, Save stays focusable so focus is not dropped", () => {
  const save = find(formWith(true), (el) => el.props.type === "submit");
  expect(save.props.disabled).toBeFalsy();
  expect(save.props["aria-disabled"]).toBe(true);
});

it("while saving, submitting the form does not save again", () => {
  const onSave = vi.fn();
  hooks.slots = [];
  hooks.cursor = 0;
  const busy = MemberForm({ directory: [], groups: [], pending: true, error: null, onSave, onCancel: vi.fn() });
  busy.props.onSubmit({ preventDefault: vi.fn() });
  expect(onSave).not.toHaveBeenCalled();

  hooks.slots = [];
  hooks.cursor = 0;
  const idle = MemberForm({ directory: [], groups: [], pending: false, error: null, onSave, onCancel: vi.fn() });
  idle.props.onSubmit({ preventDefault: vi.fn() });
  expect(onSave).toHaveBeenCalledTimes(1);
});

it("after confirming Delete, focus goes to Add member", async () => {
  hooks.slots = [];
  const focus = vi.fn();
  // Stands in for React attaching the button.
  const ref = addButton(team()).props.ref as { current: unknown } | undefined;
  if (ref) ref.current = { focus };
  summary(team()).props.onDelete?.(pressed(vi.fn()));
  confirm(team()).props.onConfirm?.();
  await settle();
  expect(focus).toHaveBeenCalled();
});

it("while saving, Deactivate and Link stay focusable and do nothing", () => {
  hooks.slots = [];
  hooks.pending = true;
  const directory: DirectoryUser[] = [{ source: "jira", id: "acc-1", name: "Ana" }];
  const deactivate = button(team({ directory }), "Deactivate");
  const link = linkButton(team({ directory }));
  for (const b of [deactivate, link]) {
    expect(b.props.disabled).toBeFalsy();
    expect(b.props["aria-disabled"]).toBe(true);
  }
  deactivate.props.onClick?.(pressed(vi.fn()));
  link.props.onClick?.(pressed(vi.fn()));
  expect(setActive).not.toHaveBeenCalled();
  expect(linkAccount).not.toHaveBeenCalled();
});

it("after Deactivate, focus goes to that member's row", () => {
  hooks.slots = [];
  const focus = vi.fn();
  stubPage(focus);
  button(team(), "Deactivate").props.onClick?.(pressed(vi.fn()));
  team({ members: [{ ...ana, active: false }] });
  commit();
  expect(focus).toHaveBeenCalled();
});

it("after Reactivate, focus goes to that member's row", () => {
  hooks.slots = [];
  const focus = vi.fn();
  stubPage(focus);
  button(team({ members: [{ ...ana, active: false }] }), "Reactivate").props.onClick?.(pressed(vi.fn()));
  team();
  commit();
  expect(focus).toHaveBeenCalled();
});

it("after Link account, focus goes to that member's row", () => {
  hooks.slots = [];
  const focus = vi.fn();
  stubPage(focus);
  const directory: DirectoryUser[] = [{ source: "jira", id: "acc-1", name: "Ana" }];
  linkButton(team({ directory })).props.onClick?.(pressed(vi.fn()));
  team({ members: [{ ...ana, jiraAccountId: "acc-1" }], directory });
  commit();
  expect(focus).toHaveBeenCalled();
});

it("after Delete, then Deactivate, the delete question is closed", () => {
  hooks.slots = [];
  summary(team()).props.onDelete?.(pressed(vi.fn()));
  button(team(), "Deactivate").props.onClick?.(pressed(vi.fn()));
  const drawn = team({ members: [{ ...ana, active: false }] });
  expect(elements(drawn).some((el) => el.type === ConfirmDelete)).toBe(false);
});

it("after Delete, then Reactivate, the delete question is closed", () => {
  hooks.slots = [];
  const inactive = [{ ...ana, active: false }];
  summary(team({ members: inactive })).props.onDelete?.(pressed(vi.fn()));
  button(team({ members: inactive }), "Reactivate").props.onClick?.(pressed(vi.fn()));
  const drawn = team();
  expect(elements(drawn).some((el) => el.type === ConfirmDelete)).toBe(false);
});

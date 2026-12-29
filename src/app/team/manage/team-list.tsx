"use client";
import Link from "next/link";
import { type FormEvent, type MouseEvent, useEffect, useRef, useState, useTransition } from "react";
import { Button, Chip, Empty, Field, Info, Initials, inputClass, PageHead, Panel } from "@/components/ui";
import type { Mode } from "@/lib/db";
import { memberName } from "@/lib/member-name";
import type { DirectoryUser, Member } from "@/lib/types";
import {
  addFromJira,
  linkAccount,
  type MemberInput,
  type Result,
  removeMember,
  setActive,
  submitMember,
} from "../actions";
import { suggestLinks } from "../match";
import type { Stored } from "./stored";

/** What the picker shows for an account. Jira ids are opaque, so show the name and add the id only when names clash. */
function label(u: DirectoryUser, all: DirectoryUser[]): string {
  if (u.source === "github") return u.id;
  return all.some((o) => o.source === u.source && o.id !== u.id && o.name === u.name) ? `${u.name} (${u.id})` : u.name;
}
function shown(source: DirectoryUser["source"], id: string | null, directory: DirectoryUser[]): string {
  const u = directory.find((x) => x.source === source && x.id === id);
  return u ? label(u, directory) : (id ?? "");
}

/** `embedded` drops the page header, for use inside a dialog. Add member stays at the top. */
export function TeamList({
  members,
  directory,
  mode,
  embedded = false,
  stored,
}: {
  members: Member[];
  directory: DirectoryUser[];
  mode: Mode;
  embedded?: boolean;
  stored?: Record<number, Stored>;
}) {
  const [editing, setEditing] = useState<number | "new" | null>(null);
  const [deleting, setDeleting] = useState<number | null>(null);
  const [closed, setClosed] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const addButtonRef = useRef<HTMLButtonElement | null>(null);
  const deleteButtonRef = useRef<HTMLButtonElement | null>(null);
  const refocus = useRef<number | null>(null);

  function run(action: () => Promise<Result>, after?: () => void) {
    setError(null);
    startTransition(async () => {
      try {
        const res = await action();
        if (res.ok) after?.();
        else setError(res.error);
      } catch {
        setError("Not saved. The server could not be reached.");
      }
    });
  }

  const active = members.filter((m) => m.active);
  const inactive = members.filter((m) => !m.active);
  const linked = new Set(members.map((m) => m.jiraAccountId));
  const suggestions = new Map(members.filter((m) => m.active).map((m) => [m.id, suggestLinks(m, members, directory)]));
  const suggested = new Set(
    [...suggestions.values()]
      .flat()
      .filter((s) => s.source === "jira")
      .map((s) => s.id),
  );
  const newcomers = directory.filter((u) => u.source === "jira" && !linked.has(u.id) && !suggested.has(u.id));
  const groups = [...new Set(members.map((m) => m.groupName).filter((g) => g !== ""))].sort((a, b) =>
    a.localeCompare(b),
  );

  const stopEditing = () => {
    if (typeof editing === "number") setClosed(editing);
    else addButtonRef.current?.focus();
    setEditing(null);
    setError(null);
  };
  const save = (input: MemberInput) => run(() => submitMember(input, mode), stopEditing);

  // A Link or Deactivate can redraw the row; once the save lands, put focus back on its Edit button.
  // biome-ignore lint/correctness/useExhaustiveDependencies: members is a signal that the list was redrawn, not a value read here
  useEffect(() => {
    const id = refocus.current;
    if (pending || id === null) return;
    refocus.current = null;
    if (document.activeElement === document.body)
      document.querySelector<HTMLElement>(`[data-member="${id}"] [data-edit]`)?.focus();
  }, [pending, members]);

  const row = (m: Member) => (
    <li key={m.id} data-member={m.id} className="py-4 first:pt-0 last:pb-0">
      {editing === m.id ? (
        <MemberForm
          member={m}
          directory={directory}
          groups={groups}
          pending={pending}
          onCancel={stopEditing}
          onSave={save}
          error={error}
        />
      ) : (
        <MemberSummary
          member={m}
          label={memberName(m, members)}
          directory={directory}
          pending={pending}
          focusEdit={closed === m.id}
          onEdit={() => {
            setEditing(m.id);
            setDeleting(null);
            setError(null);
            setClosed(null);
          }}
          onToggleActive={() => {
            if (pending) return;
            setDeleting(null);
            refocus.current = m.id;
            run(() => setActive(m.id, !m.active, mode));
          }}
          onDelete={(e) => {
            deleteButtonRef.current = e.currentTarget;
            setDeleting(m.id);
            setError(null);
          }}
        />
      )}
      {editing !== m.id && !!suggestions.get(m.id)?.length && (
        <div className="mt-3 flex flex-wrap gap-2">
          {suggestions.get(m.id)?.map((s) => (
            <Button
              key={s.source}
              aria-disabled={pending}
              className="aria-disabled:cursor-not-allowed aria-disabled:opacity-50"
              onClick={() => {
                if (pending) return;
                refocus.current = m.id;
                run(() => linkAccount(m.id, s.source, s.id, mode));
              }}
            >
              Link {s.source === "jira" ? "Jira" : "GitHub"} account {s.name}
            </Button>
          ))}
        </div>
      )}
      {deleting === m.id && (
        <ConfirmDelete
          name={memberName(m, members)}
          stored={stored?.[m.id]}
          pending={pending}
          onCancel={() => {
            deleteButtonRef.current?.focus();
            setDeleting(null);
          }}
          onConfirm={() =>
            run(
              () => removeMember(m.id, mode),
              () => {
                setDeleting(null);
                addButtonRef.current?.focus();
              },
            )
          }
        />
      )}
    </li>
  );

  const addButton = (
    <Button
      kind="primary"
      ref={addButtonRef}
      onClick={(e) => {
        addButtonRef.current = e.currentTarget;
        setEditing("new");
        setError(null);
        setClosed(null);
      }}
    >
      Add member
    </Button>
  );

  return (
    <>
      {embedded ? (
        <div className="mb-4 flex justify-end">{addButton}</div>
      ) : (
        <PageHead title="Manage team" actions={addButton} />
      )}
      <div className="space-y-4">
        {error && editing === null && (
          <p role="alert" className="rounded-md border-2 border-accent bg-panel px-3 py-2 font-medium">
            {error}
          </p>
        )}
        {editing === "new" && (
          <Panel title="New member">
            <MemberForm
              directory={directory}
              groups={groups}
              pending={pending}
              onCancel={stopEditing}
              onSave={save}
              error={error}
            />
          </Panel>
        )}
        <Panel>
          {active.length ? (
            <ul className="divide-y divide-line">{active.map(row)}</ul>
          ) : (
            <Empty title={inactive.length ? "No active members" : "No one on the team yet"}>
              {!directory.some((u) => u.source === "jira") && (
                <Link href="/settings" className="font-medium underline underline-offset-2">
                  Connect Jira in Settings
                </Link>
              )}
            </Empty>
          )}
        </Panel>
        {newcomers.length > 0 && (
          <FromJira
            users={newcomers}
            all={directory}
            pending={pending}
            onAdd={(ids, after) => run(() => addFromJira(ids, mode), after)}
          />
        )}
        {inactive.length > 0 && (
          <Panel title="Inactive">
            <ul className="divide-y divide-line">{inactive.map(row)}</ul>
          </Panel>
        )}
      </div>
    </>
  );
}

function MemberSummary({
  member: m,
  label,
  directory,
  pending,
  focusEdit,
  onEdit,
  onToggleActive,
  onDelete,
}: {
  member: Member;
  label: string;
  directory: DirectoryUser[];
  pending: boolean;
  focusEdit: boolean;
  onEdit: () => void;
  onToggleActive: () => void;
  onDelete: (e: MouseEvent<HTMLButtonElement>) => void;
}) {
  return (
    <div className="grid items-center gap-x-4 gap-y-3 md:grid-cols-[minmax(0,1.3fr)_minmax(0,1.5fr)_auto]">
      <div className="flex min-w-0 items-center gap-3">
        <Initials name={label} />
        <div className="min-w-0">
          <Link
            href={`/people/${m.id}`}
            className="flex min-h-6 items-center break-words font-medium underline underline-offset-2"
          >
            {label}
          </Link>
          <p className="text-sm text-dim">{m.role || "No role set"}</p>
        </div>
      </div>
      <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 text-sm">
        {m.groupName && (
          <>
            <dt className="text-dim">Group</dt>
            <dd className="break-words">{m.groupName}</dd>
          </>
        )}
        <dt className="text-dim">Jira</dt>
        <dd className="break-words">{shown("jira", m.jiraAccountId, directory) || "Not linked"}</dd>
        <dt className="text-dim">GitHub</dt>
        <dd className="break-words">{m.githubLogin || "Not linked"}</dd>
        <dt className="text-dim">Focus</dt>
        <dd className="tabular-nums">{m.focus}%</dd>
      </dl>
      <div className="flex flex-wrap gap-2 md:justify-end">
        <Button autoFocus={focusEdit} data-edit onClick={onEdit}>
          Edit
        </Button>
        <Button
          aria-disabled={pending}
          className="aria-disabled:cursor-not-allowed aria-disabled:opacity-50"
          onClick={onToggleActive}
        >
          {m.active ? "Deactivate" : "Reactivate"}
        </Button>
        <Button onClick={onDelete}>Delete</Button>
      </div>
    </div>
  );
}

export function ConfirmDelete({
  name,
  stored,
  pending,
  onConfirm,
  onCancel,
}: {
  name: string;
  stored?: Stored;
  pending: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const items: string[] = [];
  if (stored && stored.presence > 0)
    items.push(stored.presence === 1 ? "Presence: 1 day" : `Presence: ${stored.presence} days`);
  if (stored && stored.notes > 0) items.push(`1:1 notes: ${stored.notes}`);
  if (stored?.voice) items.push("Remembered voice");
  return (
    <div role="alertdialog" aria-label={`Delete ${name}`} className="mt-3 rounded-md border-2 border-accent p-3">
      <p className="font-medium">{`Delete ${name}?`}</p>
      {items.length > 0 && (
        <ul aria-label="Deleted with them" className="mt-2 flex flex-wrap gap-2">
          {items.map((text) => (
            <li key={text}>
              <Chip>{text}</Chip>
            </li>
          ))}
        </ul>
      )}
      <div className="mt-3 flex flex-wrap gap-2">
        <Button kind="primary" disabled={pending} onClick={onConfirm}>
          Delete
        </Button>
        {/* Focus starts on the safe choice. */}
        <Button autoFocus onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </div>
  );
}

export function MemberForm({
  member,
  directory,
  groups,
  pending,
  error,
  onSave,
  onCancel,
}: {
  member?: Member;
  directory: DirectoryUser[];
  groups: string[];
  pending: boolean;
  error: string | null;
  onSave: (input: MemberInput) => void;
  onCancel: () => void;
}) {
  const [name, setName] = useState(member?.name ?? "");
  const [role, setRole] = useState(member?.role ?? "");
  const [groupName, setGroupName] = useState(member?.groupName ?? "");
  const [focus, setFocus] = useState(String(member?.focus ?? 100));
  const [jira, setJira] = useState(() => shown("jira", member?.jiraAccountId ?? null, directory));
  const [github, setGithub] = useState(member?.githubLogin ?? "");
  const id = `member-${member?.id ?? "new"}`;
  const accounts = (source: DirectoryUser["source"]) => directory.filter((u) => u.source === source);

  function submit(e: FormEvent) {
    e.preventDefault();
    if (pending) return;
    // A picked name becomes its account id; anything else is taken as typed.
    const match = accounts("jira").find((u) => label(u, directory) === jira.trim());
    onSave({
      id: member?.id,
      name,
      role,
      groupName,
      focus: Number(focus),
      jiraAccountId: match?.id ?? jira,
      githubLogin: github,
    });
  }

  return (
    <form onSubmit={submit} className="grid gap-4 md:grid-cols-2">
      <Field label="Name" htmlFor={`${id}-name`}>
        <input
          id={`${id}-name`}
          required
          maxLength={80}
          // biome-ignore lint/a11y/noAutofocus: the form only appears on a click, and typing starts here
          autoFocus
          className={inputClass}
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
      </Field>
      <Field label="Role" htmlFor={`${id}-role`}>
        <input
          id={`${id}-role`}
          maxLength={80}
          className={inputClass}
          value={role}
          onChange={(e) => setRole(e.target.value)}
        />
      </Field>
      <Field label="Group" htmlFor={`${id}-group`}>
        <input
          id={`${id}-group`}
          list={`${id}-group-list`}
          autoComplete="off"
          maxLength={40}
          className={inputClass}
          value={groupName}
          onChange={(e) => setGroupName(e.target.value)}
        />
        <datalist id={`${id}-group-list`}>
          {groups.map((g) => (
            <option key={g} value={g} />
          ))}
        </datalist>
      </Field>
      <Field label="Jira account" htmlFor={`${id}-jira`}>
        <input
          id={`${id}-jira`}
          list={`${id}-jira-list`}
          autoComplete="off"
          placeholder={accounts("jira").length ? undefined : "Account ID"}
          className={inputClass}
          value={jira}
          onChange={(e) => setJira(e.target.value)}
        />
        <datalist id={`${id}-jira-list`}>
          {accounts("jira").map((u) => (
            <option key={u.id} value={label(u, directory)} />
          ))}
        </datalist>
      </Field>
      <Field label="GitHub login" htmlFor={`${id}-github`}>
        <input
          id={`${id}-github`}
          list={`${id}-github-list`}
          autoComplete="off"
          maxLength={64}
          className={inputClass}
          value={github}
          onChange={(e) => setGithub(e.target.value)}
        />
        <datalist id={`${id}-github-list`}>
          {accounts("github").map((u) => (
            <option key={u.id} value={u.id}>
              {u.name}
            </option>
          ))}
        </datalist>
      </Field>
      <Field label="Focus %" htmlFor={`${id}-focus`}>
        <div className="flex items-center gap-2">
          <input
            id={`${id}-focus`}
            type="number"
            min={0}
            max={100}
            step={1}
            required
            className={inputClass}
            value={focus}
            onChange={(e) => setFocus(e.target.value)}
          />
          <Info label="What Focus % means">Share of a day for sprint work. Used until there is enough history.</Info>
        </div>
      </Field>
      <div className="md:col-span-2">
        {error && (
          <p role="alert" className="mb-3 rounded-md border-2 border-accent px-3 py-2 font-medium">
            {error}
          </p>
        )}
        <div className="flex flex-wrap gap-2">
          <Button
            type="submit"
            kind="primary"
            aria-disabled={pending}
            className="aria-disabled:cursor-not-allowed aria-disabled:opacity-50"
          >
            {member ? "Save changes" : "Add member"}
          </Button>
          <Button onClick={onCancel}>Cancel</Button>
        </div>
      </div>
    </form>
  );
}

function FromJira({
  users,
  all,
  pending,
  onAdd,
}: {
  users: DirectoryUser[];
  all: DirectoryUser[];
  pending: boolean;
  onAdd: (ids: string[], after: () => void) => void;
}) {
  const [picked, setPicked] = useState<string[]>([]);
  const chosen = picked.filter((id) => users.some((u) => u.id === id));
  return (
    <Panel title="Add from Jira">
      <form
        onSubmit={(e) => {
          e.preventDefault();
          onAdd(chosen, () => setPicked([]));
        }}
      >
        <ul className="grid gap-x-4 sm:grid-cols-2 lg:grid-cols-3">
          {users.map((u) => (
            <li key={u.id}>
              <label className="flex min-h-10 cursor-pointer items-center gap-3">
                <input
                  type="checkbox"
                  className="size-5 shrink-0 accent-ink"
                  checked={chosen.includes(u.id)}
                  onChange={(e) => setPicked(e.target.checked ? [...chosen, u.id] : chosen.filter((x) => x !== u.id))}
                />
                <span className="min-w-0 break-words">{label(u, all)}</span>
              </label>
            </li>
          ))}
        </ul>
        <Button type="submit" className="mt-3" disabled={pending || !chosen.length}>
          Add {chosen.length || ""} to the team
        </Button>
      </form>
    </Panel>
  );
}

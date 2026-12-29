"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Dialog } from "@/components/dialog";
import { Explain } from "@/components/explain";
import { useStrings } from "@/components/strings";
import { Button, Chip, Field, inputClass } from "@/components/ui";
import type { Mode } from "@/lib/db";
import type { CreateAnswer, CreateResult, DraftAnswer, DraftCard } from "@/lib/tasks";
import { dirOf, shown } from "../shared";

type Card = DraftCard & { ticked: boolean };
const LOST = "No answer from Troop. Is it still running?";

async function ask<T>(body: object): Promise<T> {
  const res = await fetch("/api/jira-tasks", { method: "POST", body: JSON.stringify(body) });
  return res.json();
}

export function JiraTasks({
  meetingId,
  from,
  pointId,
  label,
}: {
  meetingId: number;
  from: Mode;
  /** Only this point is drafted. */
  pointId?: number;
  /** The button's words, in the screen's language. */
  label?: string;
}) {
  const words = useStrings().review;
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState<"" | "draft" | "create">("");
  const [answer, setAnswer] = useState<DraftAnswer | null>(null);
  const [cards, setCards] = useState<Card[]>([]);
  const [results, setResults] = useState<Record<number, CreateResult>>({});
  const [error, setError] = useState("");

  const draft = async () => {
    setBusy("draft");
    setError("");
    try {
      const r = await ask<DraftAnswer>({ action: "draft", meetingId, from, pointId });
      if (!r.ok && cards.length) {
        // A failed draft must not throw away what the lead has already edited.
        if (answer && !answer.ok) setAnswer({ ...answer, message: r.message, needs: r.needs });
        else setError(r.message);
      } else {
        setAnswer(r);
        setCards((r.drafts ?? []).map((d) => ({ ...d, ticked: !d.duplicate })));
        setResults({});
      }
    } catch {
      setError(LOST);
    }
    setBusy("");
  };
  const chosen = cards.filter((c) => c.ticked && !results[c.pointId]?.ok);
  const create = async () => {
    setBusy("create");
    setError("");
    try {
      const drafts = chosen.map(({ ticked: _, duplicate: _d, pending: _p, ...d }) => d);
      const r = await ask<CreateAnswer>({ action: "create", meetingId, from, drafts });
      if (!r.ok) setError(r.message);
      setResults((old) => ({ ...old, ...Object.fromEntries(r.results.map((x) => [x.pointId, x])) }));
      router.refresh();
    } catch {
      setError(LOST);
    }
    setBusy("");
  };
  const edit = (pointId: number, patch: Partial<Card>) =>
    setCards((old) => old.map((c) => (c.pointId === pointId ? { ...c, ...patch } : c)));

  return (
    <>
      <Button
        onClick={() => {
          setOpen(true);
          if (!answer && !busy) void draft();
        }}
      >
        {label ?? words.createJira}
      </Button>
      <Dialog open={open} onClose={() => setOpen(false)} title="Jira tasks" variant="wide" keepMounted english>
        {busy === "draft" ? (
          <p role="status" className="flex items-center gap-3 py-8 text-dim">
            <span
              aria-hidden
              className="size-5 animate-spin rounded-full border-2 border-line border-t-ink motion-reduce:animate-none"
            />
            Drafting…
          </p>
        ) : (
          <div className="grid gap-4">
            {answer && !answer.ok && (
              <div role="alert" className="font-medium break-words">
                <Explain text={answer.message} />{" "}
                {answer.needs && (
                  <Link href="/settings" className="underline underline-offset-2">
                    Open Settings
                  </Link>
                )}
              </div>
            )}
            {answer?.problem && <p className="rounded-md bg-warn-soft px-3 py-2 break-words">{answer.problem}</p>}
            {answer?.ok && !cards.length && <p>Nothing here needs a ticket</p>}
            {answer &&
              cards.map((c) => (
                <TaskCard
                  key={c.pointId}
                  card={c}
                  answer={answer}
                  result={results[c.pointId]}
                  busy={!!busy}
                  edit={(patch) => edit(c.pointId, patch)}
                />
              ))}
            {error && (
              <div role="alert" className="font-medium break-words">
                <Explain text={error} />
              </div>
            )}
            <div className="flex flex-wrap justify-end gap-2">
              {answer?.needs !== "jira" && (
                <Button disabled={!!busy} onClick={() => void draft()}>
                  Draft again
                </Button>
              )}
              {cards.length > 0 && (
                <Button kind="primary" disabled={!!busy || !chosen.length} onClick={() => void create()}>
                  {busy === "create" ? "Creating…" : `Create ${chosen.length} in Jira`}
                </Button>
              )}
            </div>
          </div>
        )}
      </Dialog>
    </>
  );
}

function TaskCard({
  card,
  answer,
  result,
  busy,
  edit,
}: {
  card: Card;
  answer: DraftAnswer;
  result?: CreateResult;
  busy: boolean;
  edit: (patch: Partial<Card>) => void;
}) {
  const locked = busy || !!result?.ok;
  const id = (name: string) => `task-${card.pointId}-${name}`;
  const project = answer.projects.find((p) => p.key === card.project);
  const duplicate = answer.tickets[card.duplicate];
  return (
    <fieldset className="min-w-0 rounded-[10px] border border-line p-3">
      <legend className="sr-only">{card.title}</legend>
      {card.pending && <Chip>Sent, no answer</Chip>}
      <div className="flex items-start gap-3">
        <input
          type="checkbox"
          aria-label={`Create: ${card.title}`}
          checked={card.ticked || !!result?.ok}
          disabled={locked}
          onChange={(e) => edit({ ticked: e.target.checked })}
          className="mt-2.5 size-5 shrink-0 accent-brand"
        />
        <input
          aria-label="Title"
          dir={dirOf(card.title)}
          value={card.title}
          maxLength={255}
          disabled={locked}
          onChange={(e) => edit({ title: e.target.value })}
          className={`${inputClass} font-medium`}
        />
      </div>
      {duplicate && (
        <p className="mt-2 text-sm">
          <a
            href={duplicate.url}
            target="_blank"
            rel="noreferrer"
            className="inline-block rounded-md bg-warn-soft px-2 py-0.5 font-medium underline underline-offset-2"
          >
            Looks like {card.duplicate}: <bdi>{shown(duplicate.summary)}</bdi>
          </a>
        </p>
      )}
      <textarea
        aria-label="Description"
        dir={dirOf(card.body)}
        rows={4}
        value={card.body}
        maxLength={10_000}
        disabled={locked}
        onChange={(e) => edit({ body: e.target.value })}
        className={`${inputClass} mt-2 py-2`}
      />
      <div className="mt-2 grid gap-2 sm:grid-cols-4">
        <Field label="Type" htmlFor={id("type")}>
          <select
            id={id("type")}
            value={card.type}
            disabled={locked}
            onChange={(e) => edit({ type: e.target.value })}
            className={inputClass}
          >
            {project?.types.map((t) => (
              <option key={t}>{t}</option>
            ))}
          </select>
        </Field>
        <Field label="Project" htmlFor={id("project")}>
          <select
            id={id("project")}
            value={card.project}
            disabled={locked}
            onChange={(e) => {
              const types = answer.projects.find((p) => p.key === e.target.value)?.types ?? [];
              edit({ project: e.target.value, type: types.includes(card.type) ? card.type : (types[0] ?? "") });
            }}
            className={inputClass}
          >
            {answer.projects.map((p) => (
              <option key={p.key} value={p.key}>
                {p.key === p.name ? p.key : `${p.key}: ${p.name}`}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Assignee" htmlFor={id("assignee")}>
          <select
            id={id("assignee")}
            value={card.assignee}
            disabled={locked}
            onChange={(e) => edit({ assignee: e.target.value })}
            className={inputClass}
          >
            <option value="">Unassigned</option>
            {answer.people.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Due date" htmlFor={id("due")}>
          <input
            id={id("due")}
            type="date"
            value={card.due}
            disabled={locked}
            onChange={(e) => edit({ due: e.target.value })}
            className={inputClass}
          />
        </Field>
      </div>
      {result && (
        <p role="status" className={`mt-2 rounded-md px-2 py-1 text-sm ${result.ok ? "bg-good-soft" : "bg-bad-soft"}`}>
          {result.ok && (
            <a href={result.url} target="_blank" rel="noreferrer" className="font-medium underline underline-offset-2">
              {result.key} in Jira
            </a>
          )}{" "}
          {result.message}
        </p>
      )}
    </fieldset>
  );
}

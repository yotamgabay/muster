"use client";
import { type FormEvent, useLayoutEffect, useRef, useState, useTransition } from "react";
import { useStrings } from "@/components/strings";
import { Button, inputClass } from "@/components/ui";
import type { Mode } from "@/lib/db";
import type { PointKind } from "@/lib/types";
import { claimPoint, createPoint, type Result, removePoint, tickPoint } from "./actions";
import { AddEvent } from "./add-event";
import { Marked } from "./marked";
import { dirOf, shown } from "./shared";

type Dir = "rtl" | "ltr";
export interface Row {
  id: number;
  text: string;
  who: string;
  done: boolean;
  /**
   * Where in the transcript it was said, and when. A plain link, because the browser then opens the closed
   * section by itself.
   */
  source: { href: string; time: string } | null;
  /**
   * Google Calendar. Undefined = no button. `url` is the event once it is added, and `when` says when; `day` is the
   * meeting's day, which "Thursday" and similar words are read from.
   */
  calendar?: { url: string; when: string; day: string; event?: { day: string; time: string } };
  /** The day of a task with no calendar event, already formatted. It shows in the meta line, and alone makes it appear. */
  due?: string;
  /** The Jira ticket made from this point. */
  ticket?: { key: string; url: string };
  /**
   * A task: true is the lead's (tick box when ticking is on); false is not theirs (no box, a "Mine" button). Undefined
   * has no button, and its box follows ticking, as for questions and changes.
   */
  mine?: boolean;
}

function useRun() {
  const words = useStrings().library;
  const [error, setError] = useState("");
  const [busy, start] = useTransition();
  const run = (job: () => Promise<Result>, after?: () => void) =>
    start(async () => {
      try {
        const r = await job();
        setError(r.ok ? "" : r.message);
        if (r.ok) after?.();
      } catch {
        setError(words.notSavedFile);
      }
    });
  const alert = error && (
    <p role="alert" dir="auto" className="mt-2 font-medium">
      {error}
    </p>
  );
  return { busy, run, alert };
}

/** Asks once more, because what the model wrote cannot be brought back. */
function Remove({ text, busy, onRemove }: { text: string; busy: boolean; onRemove: () => void }) {
  const t = useStrings();
  const [asking, setAsking] = useState(false);
  // Where focus goes once the row is gone: the next row's Remove, then the previous one's, then the add control.
  const next = useRef<(HTMLElement | null | undefined)[]>([]);
  useLayoutEffect(
    () => () => {
      if (!next.current.some(Boolean)) return;
      // The commit that drops the row also enables the buttons beside it, so focus waits until it is done.
      queueMicrotask(() => {
        if (document.activeElement !== document.body) return;
        next.current.find((el) => el?.isConnected)?.focus();
      });
    },
    [],
  );
  return (
    <button
      type="button"
      disabled={busy}
      data-remove
      aria-label={asking ? t.library.removeSure(text) : t.library.removeThis(text)}
      onClick={(e) => {
        if (!asking) return setAsking(true);
        const row = e.currentTarget.closest("li");
        next.current = [
          row?.nextElementSibling?.querySelector<HTMLElement>("[data-remove]"),
          row?.previousElementSibling?.querySelector<HTMLElement>("[data-remove]"),
          e.currentTarget.closest("section")?.querySelector<HTMLElement>("[data-add]"),
        ];
        onRemove();
      }}
      onBlur={() => setAsking(false)}
      className={`grid h-6 shrink-0 place-items-center rounded-sm text-sm ${asking ? "bg-bad-soft px-2 font-medium" : "w-6 text-dim hover:bg-sunk hover:text-ink focus-visible:opacity-100 group-hover:opacity-100 [@media(hover:hover)]:opacity-0"}`}
    >
      {asking ? (
        t.review.remove
      ) : (
        <svg aria-hidden viewBox="0 0 12 12" className="size-3 stroke-current stroke-2">
          <path d="M2 2 10 10M10 2 2 10" />
        </svg>
      )}
    </button>
  );
}

/**
 * Keeps focus on a task control that a save may redraw: a claim moves its row to another list, and a tick can take it
 * away. Pressing the control records the task controls nearest to it, its own first. Once its control is gone with
 * focus on the body, focus goes to the first of those still in the page. Moving focus elsewhere forgets them, so a
 * later removal of the row is left to Remove.
 */
function useTaskFocus(task: string) {
  const near = useRef<string[]>([]);
  useLayoutEffect(
    () => () => {
      if (!near.current.length) return;
      // The commit that drops the control also enables the buttons beside it, so focus waits until it is done.
      queueMicrotask(() => {
        if (document.activeElement !== document.body) return;
        for (const name of near.current) {
          const el = document.querySelector<HTMLElement>(`[data-task="${name}"]`);
          if (!el) continue;
          // Focus does nothing inside a closed <details>, such as the follow-up's "N more".
          const details = el.closest<HTMLDetailsElement>("details");
          if (details) details.open = true;
          el.focus();
          return;
        }
      });
    },
    [],
  );
  return {
    arm: () => {
      const all = Array.from(document.querySelectorAll<HTMLElement>("[data-task]"), (el) => el.dataset.task ?? "");
      const at = all.indexOf(task);
      near.current = at < 0 ? [task] : [task, ...all.slice(at + 1), ...all.slice(0, at).reverse()];
    },
    onBlur: (e: { currentTarget: Element }) => {
      // A switch to another window blurs too, but leaves the control as the active element.
      if (document.activeElement !== e.currentTarget) near.current = [];
    },
  };
}

function TickBox({
  id,
  done,
  busy,
  onTick,
}: {
  id: number;
  done: boolean;
  busy: boolean;
  onTick: (checked: boolean) => void;
}) {
  const { arm, onBlur } = useTaskFocus(`tick-${id}`);
  return (
    <input
      id={`point-${id}`}
      data-task={`tick-${id}`}
      type="checkbox"
      checked={done}
      aria-disabled={busy}
      onChange={(e) => {
        if (busy) return;
        arm();
        onTick(e.target.checked);
      }}
      onBlur={onBlur}
      className="mt-0.5 size-5 shrink-0 accent-brand aria-disabled:cursor-not-allowed aria-disabled:opacity-50"
    />
  );
}

function ClaimButton({
  id,
  text,
  mine,
  busy,
  onClaim,
}: {
  id: number;
  text: string;
  mine: boolean;
  busy: boolean;
  onClaim: () => void;
}) {
  const t = useStrings();
  const { arm, onBlur } = useTaskFocus(`claim-${id}`);
  return (
    <button
      type="button"
      data-task={`claim-${id}`}
      aria-disabled={busy}
      aria-label={mine ? t.library.notMineThis(text) : t.library.mineThis(text)}
      onClick={() => {
        if (busy) return;
        arm();
        onClaim();
      }}
      onBlur={onBlur}
      className="underline underline-offset-2 hover:text-ink aria-disabled:cursor-not-allowed aria-disabled:opacity-50"
    >
      <bdi>{mine ? t.review.notMine : t.review.mine}</bdi>
    </button>
  );
}

/** Points with a tick box when they are something to do, and plain otherwise. */
export function Points({
  rows,
  tick,
  remove,
  dir,
  from,
  known,
}: {
  rows: Row[];
  tick: boolean;
  remove: boolean;
  dir: Dir;
  /** The data the page was drawn from. */
  from: Mode;
  /** The team's correct spellings: when given, every word of a point can be fixed, see marked.tsx. */
  known?: string[];
}) {
  const t = useStrings();
  const { busy, run, alert } = useRun();
  const [adding, setAdding] = useState<Row | null>(null);
  return (
    <>
      <ul dir={dir} className="-my-1 divide-y divide-line">
        {rows.map((r) => {
          // Only the lead's own tasks can be ticked: someone else's stays as it is. Questions and changes keep their box.
          const ticking = tick && r.mine !== false;
          return (
            <li key={r.id} className="group flex items-start gap-3 py-2.5">
              {ticking && (
                <TickBox
                  id={r.id}
                  done={r.done}
                  busy={busy}
                  onTick={(checked) => run(() => tickPoint(r.id, checked, from))}
                />
              )}
              <div className="min-w-0 flex-1">
                <label
                  htmlFor={ticking ? `point-${r.id}` : undefined}
                  className={`block [overflow-wrap:anywhere] ${r.done ? "text-dim line-through" : ""}`}
                >
                  {known ? <Marked text={r.text} known={known} /> : <bdi dir={dirOf(r.text)}>{shown(r.text)}</bdi>}
                </label>
                {(r.who || r.due || r.source || r.calendar || r.ticket || r.mine !== undefined) && (
                  <p className="flex flex-wrap gap-x-3 text-sm text-dim">
                    {r.who && <bdi className={r.done ? "" : "font-medium text-ink"}>{r.who}</bdi>}
                    {r.mine !== undefined && (
                      <ClaimButton
                        id={r.id}
                        text={r.text}
                        mine={r.mine}
                        busy={busy}
                        onClaim={() => run(() => claimPoint(r.id, !r.mine, from))}
                      />
                    )}
                    {r.due && <span>{r.due}</span>}
                    {r.source && (
                      <a href={r.source.href} className="underline underline-offset-2 hover:text-ink">
                        {r.source.time ? t.library.saidAt(r.source.time) : t.library.inTranscript}
                      </a>
                    )}
                    {r.ticket && (
                      <a
                        href={r.ticket.url}
                        target="_blank"
                        rel="noreferrer"
                        className="underline underline-offset-2 hover:text-ink"
                      >
                        {r.ticket.key}
                      </a>
                    )}
                    {r.calendar?.url && (
                      <a
                        href={r.calendar.url}
                        target="_blank"
                        rel="noreferrer"
                        className="underline underline-offset-2 hover:text-ink"
                      >
                        {t.review.inCalendar(r.calendar.when)}
                      </a>
                    )}
                    {r.calendar && !r.calendar.url && !r.done && (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => setAdding(r)}
                        className="underline underline-offset-2 hover:text-ink"
                      >
                        {t.review.addCalendar}
                      </button>
                    )}
                  </p>
                )}
              </div>
              {remove && <Remove text={r.text} busy={busy} onRemove={() => run(() => removePoint(r.id, from))} />}
            </li>
          );
        })}
      </ul>
      {adding?.calendar && (
        <AddEvent
          key={adding.id}
          pointId={adding.id}
          text={adding.text}
          meetingDay={adding.calendar.day}
          from={from}
          onClose={() => setAdding(null)}
        />
      )}
      {alert}
    </>
  );
}

/** One quiet word until it is needed. */
export function AddPoint({
  meetingId,
  kind,
  label: given,
  oneOnOne = false,
  dir,
  choices,
  from,
}: {
  meetingId: number;
  kind: PointKind;
  /** Left out, it is the screen language's words for the kind. */
  label?: string;
  oneOnOne?: boolean;
  dir: Dir;
  /** `v<voiceId>` for a voice, `m<memberId>` for a team member, `g<guestId>` for a guest. */
  choices?: { value: string; name: string }[];
  /** The data the page was drawn from. */
  from: Mode;
}) {
  const words = useStrings().review;
  const label = given ?? (oneOnOne ? words.addOne[kind] : words.add[kind]);
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  const [who, setWho] = useState("");
  const { busy, run, alert } = useRun();
  const [escaped, setEscaped] = useState(false);
  // The page refreshes while transcribing, so a choice picked earlier may no longer be listed.
  const chosen = choices?.some((c) => c.value === who) ? who : "";
  const add = (e: FormEvent) => {
    e.preventDefault();
    const voiceId = chosen.startsWith("v") ? Number(chosen.slice(1)) : null;
    const memberId = chosen.startsWith("m") ? Number(chosen.slice(1)) : null;
    const guestId = chosen.startsWith("g") ? Number(chosen.slice(1)) : null;
    run(
      () => createPoint(meetingId, kind, text, voiceId, memberId, from, guestId),
      () => {
        setText("");
        setWho("");
      },
    );
  };
  if (!open)
    return (
      <button
        type="button"
        // biome-ignore lint/a11y/noAutofocus: it takes back the focus its input had when Escape removed it
        autoFocus={escaped}
        data-add
        onClick={() => setOpen(true)}
        className="mt-3 min-h-6 text-sm text-dim underline underline-offset-2 hover:text-ink"
      >
        {label}
      </button>
    );
  return (
    <form onSubmit={add} className="mt-3">
      <div className="flex gap-2">
        <input
          // biome-ignore lint/a11y/noAutofocus: it replaces the button that was just pressed
          autoFocus
          data-add
          aria-label={label}
          placeholder={label}
          dir={text ? dirOf(text) : dir}
          value={text}
          maxLength={400}
          autoComplete="off"
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key !== "Escape") return;
            e.preventDefault();
            setOpen(false);
            setEscaped(true);
          }}
          className={inputClass}
        />
        <Button type="submit" disabled={busy || !text.trim()}>
          {words.addButton}
        </Button>
      </div>
      {choices?.length ? (
        <select
          aria-label={words.whoDoes}
          value={chosen}
          onChange={(e) => setWho(e.target.value)}
          className={`${inputClass} mt-2`}
        >
          <option value="">{words.whoDoesAsk}</option>
          {choices
            .filter((c) => !c.value.startsWith("g"))
            .map((c) => (
              <option key={c.value} value={c.value}>
                {c.name}
              </option>
            ))}
          {choices.some((c) => c.value.startsWith("g")) && (
            <optgroup label={words.guests}>
              {choices
                .filter((c) => c.value.startsWith("g"))
                .map((c) => (
                  <option key={c.value} value={c.value}>
                    {c.name}
                  </option>
                ))}
            </optgroup>
          )}
        </select>
      ) : null}
      {alert}
    </form>
  );
}

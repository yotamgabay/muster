import type { Metadata } from "next";
import type { ReactNode } from "react";
import { Field, inputClass, PageHead, Panel } from "@/components/ui";
import { formatDay } from "@/lib/dates";
import { getMode, hasSecret, lastSyncs, loadSnapshot } from "@/lib/db";
import { addHoliday, removeHoliday, saveHistory, saveWorkWeek, switchMode } from "./actions";
import { GithubForm, JiraForm, type LastSync } from "./connections";
import { ActionButton, SaveForm } from "./form";
import { StagesForm } from "./stages";

export const metadata: Metadata = { title: "Settings" };

const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

/** "Sun to Thu" for an unbroken run (which may wrap past Saturday), else the days listed. */
function weekText(days: number[]) {
  const short = (d: number) => DAYS[d]!.slice(0, 3);
  if (days.length === 7) return "every day";
  const starts = days.filter((d) => !days.includes((d + 6) % 7));
  if (days.length > 2 && starts.length === 1)
    return `${short(starts[0]!)} to ${short((starts[0]! + days.length - 1) % 7)}`;
  return days.map(short).join(", ");
}

/** A closed section whose summary row already shows the current value. */
function Section({ title, value, children }: { title: string; value: string; children: ReactNode }) {
  return (
    <details className="min-w-0 rounded-lg bg-panel">
      <summary className="p-4 break-words sm:px-5">
        <span className="font-medium">{title}:</span> <span className="text-dim">{value}</span>
      </summary>
      <div className="border-t border-line p-4 sm:p-5">{children}</div>
    </details>
  );
}

export default function Page() {
  const mode = getMode();
  const demo = mode === "demo";
  const { settings: s, holidays, issues, transitions } = loadSnapshot();
  const seen = [...new Set([...issues.map((i) => i.status), ...transitions.flatMap((t) => [t.from, t.to])])]
    .filter(Boolean)
    .sort();
  const runs = lastSyncs();
  const last = (source: "jira" | "github"): LastSync | null => {
    const r = runs.find((x) => x.source === source);
    return r
      ? {
          ok: r.ok,
          message: r.message,
          at: new Date(r.finishedAt).toLocaleString("en-GB", {
            day: "numeric",
            month: "short",
            hour: "2-digit",
            minute: "2-digit",
          }),
        }
      : null;
  };

  return (
    // Keyed so forms drop their typed values when the data set changes.
    <div key={mode}>
      <PageHead title="Settings" />
      <div className="grid gap-4">
        <Panel title="Data" note="The sample team and your own data are kept apart.">
          <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Data shown">
            {(
              [
                ["demo", "Sample team"],
                ["live", "My own data"],
              ] as const
            ).map(([m, label]) => (
              <ActionButton
                key={m}
                action={switchMode.bind(null, m)}
                kind={mode === m ? "primary" : "plain"}
                aria-pressed={mode === m}
                pendingLabel="Switching…"
              >
                {label}
              </ActionButton>
            ))}
          </div>
        </Panel>

        {demo ? (
          <Panel title="Jira and GitHub" note="Switch to your own data to connect them.">
            <ActionButton action={switchMode.bind(null, "live")} pendingLabel="Switching…">
              Switch to my own data
            </ActionButton>
          </Panel>
        ) : (
          <div className="grid items-start gap-4 lg:grid-cols-2">
            <Panel title="Jira">
              <JiraForm
                site={s.jiraSite}
                email={s.jiraEmail}
                projects={s.jiraProjects}
                boardId={s.jiraBoardId}
                saved={hasSecret("jiraToken")}
                last={last("jira")}
              />
            </Panel>
            <Panel title="GitHub">
              <GithubForm
                host={s.githubHost}
                auth={s.githubAuth}
                repos={s.githubRepos}
                saved={hasSecret("githubToken")}
                last={last("github")}
              />
            </Panel>
          </div>
        )}

        <div className="grid gap-2">
          <Section
            title="Workflow stages"
            value={`work starts at ${s.devStatuses[0] ?? "none"}, ends at ${s.doneStatuses[0] ?? "none"}`}
          >
            <p className="mb-4 text-sm text-dim">Jira status names for each stage, separated by commas.</p>
            <StagesForm initial={s} seen={seen} />
          </Section>

          <Section title="Working week" value={weekText(s.workWeek)}>
            <SaveForm action={saveWorkWeek}>
              <fieldset className="flex flex-wrap gap-2">
                <legend className="sr-only">Working days</legend>
                {DAYS.map((name, i) => (
                  <label
                    key={name}
                    className="flex min-h-10 cursor-pointer items-center gap-2 rounded-md border border-line px-3 has-checked:border-ink has-checked:bg-sunk"
                  >
                    <input
                      type="checkbox"
                      name="day"
                      value={i}
                      defaultChecked={s.workWeek.includes(i)}
                      className="size-4 accent-ink"
                    />
                    <span aria-hidden>{name.slice(0, 3)}</span>
                    <span className="sr-only">{name}</span>
                  </label>
                ))}
              </fieldset>
            </SaveForm>
          </Section>

          <Section title="Holidays" value={holidays.length ? `${holidays.length} added` : "none added"}>
            <p className="mb-4 text-sm text-dim">Days nobody works. They are left out of durations and capacity.</p>
            <div className="grid items-start gap-6 lg:grid-cols-2">
              <SaveForm action={addHoliday} label="Add holiday" reset>
                <div className="grid gap-4 sm:grid-cols-2">
                  <Field label="Date" htmlFor="holiday-day">
                    <input id="holiday-day" name="day" type="date" className={inputClass} />
                  </Field>
                  <Field label="Name" htmlFor="holiday-name">
                    <input id="holiday-name" name="name" maxLength={80} className={inputClass} />
                  </Field>
                </div>
              </SaveForm>
              {holidays.length > 0 && (
                <ul className="max-h-80 min-w-0 divide-y divide-line overflow-y-auto">
                  {holidays.map((h) => (
                    <li key={h.day} className="flex flex-wrap items-center gap-x-3 py-2">
                      <span className="w-28 shrink-0 text-dim">
                        {formatDay(h.day, { day: "numeric", month: "short", year: "numeric" })}
                      </span>
                      <span className="min-w-0 flex-1 break-words">{h.name}</span>
                      <ActionButton
                        action={removeHoliday.bind(null, h.day)}
                        pendingLabel="Removing…"
                        aria-label={`Remove ${h.name}`}
                      >
                        Remove
                      </ActionButton>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </Section>

          <Section title="History window" value={`${s.historyDays} days`}>
            <SaveForm action={saveHistory} className="max-w-xs">
              <Field label="How far back to look" htmlFor="historyDays" hint="Sync again after widening it.">
                <select id="historyDays" name="historyDays" defaultValue={s.historyDays} className={inputClass}>
                  {[30, 60, 90, 180].map((n) => (
                    <option key={n} value={n}>
                      {n} days
                    </option>
                  ))}
                </select>
              </Field>
            </SaveForm>
          </Section>
        </div>
      </div>
    </div>
  );
}

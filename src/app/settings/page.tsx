import type { Metadata } from "next";
import { Field, inputClass, PageHead, Panel } from "@/components/ui";
import { formatDay } from "@/lib/dates";
import { getMode, hasSecret, lastSyncs, loadSnapshot } from "@/lib/db";
import { addHoliday, removeHoliday, saveHistory, saveWorkWeek, switchMode } from "./actions";
import { GithubForm, JiraForm, type LastSync } from "./connections";
import { ActionButton, SaveForm } from "./form";
import { StagesForm } from "./stages";

export const metadata: Metadata = { title: "Settings" };

const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

export default function Page() {
  const mode = getMode();
  const demo = mode === "demo";
  const { settings: s, holidays, issues, transitions } = loadSnapshot();
  const seen = [...new Set([...issues.map((i) => i.status), ...transitions.flatMap((t) => [t.from, t.to])])].filter(Boolean).sort();
  const runs = lastSyncs();
  const last = (source: "jira" | "github"): LastSync | null => {
    const r = runs.find((x) => x.source === source);
    return r ? { ok: r.ok, message: r.message, at: new Date(r.finishedAt).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) } : null;
  };

  return (
    // Keyed so forms drop their typed values when the data set changes.
    <div key={mode}>
      <PageHead title="Settings" sub="Where the data comes from and how your team works." />
      <div className="grid gap-4">
        <Panel title="Data" note="The sample team and your own data are stored in separate files and never mix. Switching keeps both.">
          <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Data shown">
            {([["demo", "Sample team"], ["live", "My own data"]] as const).map(([m, label]) => (
              <ActionButton key={m} action={switchMode.bind(null, m)} kind={mode === m ? "primary" : "plain"} aria-pressed={mode === m} pendingLabel="Switching…">
                {label}
              </ActionButton>
            ))}
          </div>
        </Panel>

        {demo ? (
          <Panel title="Jira and GitHub" note="Connections are off while you look at the sample team, so real and invented data cannot mix.">
            <div className="flex flex-wrap items-center gap-2">
              <ActionButton action={switchMode.bind(null, "live")} pendingLabel="Switching…">Switch to my own data to connect</ActionButton>
            </div>
          </Panel>
        ) : (
          <div className="grid items-start gap-4 lg:grid-cols-2">
            <Panel title="Jira connection">
              <JiraForm site={s.jiraSite} email={s.jiraEmail} projects={s.jiraProjects} boardId={s.jiraBoardId} saved={hasSecret("jiraToken")} last={last("jira")} />
            </Panel>
            <Panel title="GitHub connection">
              <GithubForm repos={s.githubRepos} saved={hasSecret("githubToken")} last={last("github")} />
            </Panel>
          </div>
        )}

        <div className="grid items-start gap-4 lg:grid-cols-2">
          <Panel title="Workflow stages" note="Which Jira status names mean each stage. Separate names with commas.">
            <StagesForm initial={s} seen={seen} />
          </Panel>

          <div className="grid min-w-0 gap-4">
            <Panel title="Working week" note="Days your team normally works.">
              <SaveForm action={saveWorkWeek}>
                <fieldset className="flex flex-wrap gap-2">
                  <legend className="sr-only">Working days</legend>
                  {DAYS.map((name, i) => (
                    <label key={name} className="flex min-h-10 cursor-pointer items-center gap-2 rounded-md border border-line px-3 has-checked:border-ink has-checked:bg-sunk">
                      <input type="checkbox" name="day" value={i} defaultChecked={s.workWeek.includes(i)} className="size-4 accent-ink" />
                      <span aria-hidden>{name.slice(0, 3)}</span>
                      <span className="sr-only">{name}</span>
                    </label>
                  ))}
                </fieldset>
              </SaveForm>
            </Panel>

            <Panel title="History window" note="How far back statistics and sync look.">
              <SaveForm action={saveHistory}>
                <Field label="Window" htmlFor="historyDays" hint="Sync again after widening it.">
                  <select id="historyDays" name="historyDays" defaultValue={s.historyDays} className={inputClass}>
                    {[30, 60, 90, 180].map((n) => <option key={n} value={n}>{n} days</option>)}
                  </select>
                </Field>
              </SaveForm>
            </Panel>
          </div>
        </div>

        <Panel title="Team holidays" note="Days nobody is expected to work. They are left out of durations and capacity.">
          <div className="grid items-start gap-6 lg:grid-cols-2">
            <SaveForm action={addHoliday} label="Add holiday" reset>
              <div className="grid gap-4 sm:grid-cols-2">
                <Field label="Date" htmlFor="holiday-day"><input id="holiday-day" name="day" type="date" className={inputClass} /></Field>
                <Field label="Name" htmlFor="holiday-name"><input id="holiday-name" name="name" maxLength={80} className={inputClass} /></Field>
              </div>
            </SaveForm>
            {holidays.length === 0 ? <p className="text-dim">No holidays added yet.</p> : (
              <ul className="max-h-80 min-w-0 divide-y divide-line overflow-y-auto">
                {holidays.map((h) => (
                  <li key={h.day} className="flex flex-wrap items-center gap-x-3 py-2">
                    <span className="w-28 shrink-0 text-dim">{formatDay(h.day, { day: "numeric", month: "short", year: "numeric" })}</span>
                    <span className="min-w-0 flex-1 break-words">{h.name}</span>
                    <ActionButton action={removeHoliday.bind(null, h.day)} pendingLabel="Removing…" aria-label={`Remove ${h.name}`}>Remove</ActionButton>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </Panel>
      </div>
    </div>
  );
}

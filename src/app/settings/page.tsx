import type { Metadata } from "next";
import { Fragment } from "react";
import { SourceMark } from "@/components/source";
import { Tabs } from "@/components/tabs";
import { Field, Info, inputClass, PageHead } from "@/components/ui";
import { UpdatePanel } from "@/components/update";
import { plural } from "@/lib/brief";
import { formatDay } from "@/lib/dates";
import {
  connectedSources,
  getMode,
  hasSecret,
  lastSyncs,
  listHolidays,
  listMembers,
  loadSnapshot,
  type Mode,
} from "@/lib/db";
import { leadOf } from "@/lib/meetings/mine";
import { hasPrints, listGuests, listTeamWords, rememberedVoices } from "@/lib/meetings/store";
import { memberName } from "@/lib/member-name";
import { unlistedStatuses } from "@/lib/metrics";
import type { Holiday, Issue, Settings, SyncRun, WordsModel } from "@/lib/types";
import { WhoAmI } from "../meetings/who-am-i";
import {
  addHoliday,
  forgetVoice,
  forgetVoices,
  removeHoliday,
  removeLlm,
  saveEstimateField,
  saveHebrewHolidays,
  saveHistory,
  saveLiveWords,
  saveTaskSettings,
  saveWordsModel,
  saveWorkWeek,
  switchMode,
} from "./actions";
import { BrainForm } from "./brain-form";
import { ConnectionCard } from "./card";
import { GithubForm, JiraForm, type LastSync } from "./connections";
import { EstimateFieldForm } from "./estimate-field";
import { fieldLabels } from "./field-labels";
import { ActionButton, SaveForm } from "./form";
import { GoogleForm } from "./google-form";
import { Section } from "./group";
import { Guests } from "./guests";
import { LlmForm } from "./llm-form";
import { OpenOnHash } from "./open-hash";
import { StagesForm } from "./stages";
import { TaskSettings } from "./task-settings";
import { TeamWords } from "./team-words";

export const metadata: Metadata = { title: "Settings" };

const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

/** "Sun to Thu" for an unbroken run (which may wrap past Saturday), else the days listed. */
function weekText(days: number[]) {
  const short = (d: number) => DAYS.at(d)?.slice(0, 3);
  if (days.length === 7) return "every day";
  const starts = days.filter((d) => !days.includes((d + 6) % 7));
  const [start] = starts;
  if (days.length > 2 && starts.length === 1 && start !== undefined)
    return `${short(start)} to ${short((start + days.length - 1) % 7)}`;
  return days.map(short).join(", ");
}

function DataPanel({ mode }: { mode: Mode }) {
  return (
    <fieldset className="flex min-w-0 flex-wrap items-center gap-2">
      <legend className="sr-only">Data shown</legend>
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
    </fieldset>
  );
}

function lastSync(runs: SyncRun[], source: SyncRun["source"]): LastSync | null {
  const r = runs.find((x) => x.source === source);
  if (!r) return null;
  const at = new Date(r.finishedAt).toLocaleString("en-GB", {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });
  return { ok: r.ok, message: r.message, at };
}

/** Small inline marks for the two connections that have no system mark. */
const iconClass = "size-4 shrink-0 fill-none stroke-dim stroke-[1.5]";
const LiteLLMIcon = () => (
  <svg aria-hidden viewBox="0 0 16 16" className={iconClass}>
    <path d="M2.5 3.5h11v7H7l-3 2.5v-2.5h-1.5z" strokeLinejoin="round" />
  </svg>
);
const CalendarIcon = () => (
  <svg aria-hidden viewBox="0 0 16 16" className={iconClass}>
    <rect x="2" y="3" width="12" height="11" rx="2" />
    <path d="M2 6.5h12M5.5 1.5v3M10.5 1.5v3" />
  </svg>
);

const BrainIcon = () => (
  <svg aria-hidden viewBox="0 0 16 16" className={iconClass}>
    <path d="M3 2.5h8a2 2 0 0 1 2 2v9H5a2 2 0 0 1-2-2zM3 11.500a2 2 0 0 1 2-2h8" strokeLinejoin="round" />
  </svg>
);

function Connections({ mode, settings: s }: { mode: Mode; settings: Settings }) {
  if (mode === "demo") {
    return (
      <ActionButton action={switchMode.bind(null, "live")} pendingLabel="Switching…">
        Switch to my own data
      </ActionButton>
    );
  }
  const runs = lastSyncs();
  const sources = connectedSources();
  return (
    <ul className="divide-y divide-line rounded-[10px] border border-line bg-panel">
      <ConnectionCard
        name="Jira"
        icon={
          <span
            aria-hidden
            className="pointer-events-none flex size-4 shrink-0 items-center [&>span]:flex [&>span]:items-center [&_svg]:ms-0"
          >
            <SourceMark from="jira" large />
          </span>
        }
        connected={sources.includes("jira")}
        last={lastSync(runs, "jira")}
      >
        <JiraForm
          site={s.jiraSite}
          email={s.jiraEmail}
          projects={s.jiraProjects}
          boardId={s.jiraBoardId}
          saved={hasSecret("jiraToken")}
          last={lastSync(runs, "jira")}
        />
      </ConnectionCard>
      <ConnectionCard
        name="GitHub"
        icon={
          <span
            aria-hidden
            className="pointer-events-none flex size-4 shrink-0 items-center [&>span]:flex [&>span]:items-center [&_svg]:ms-0"
          >
            <SourceMark from="github" large />
          </span>
        }
        connected={sources.includes("github")}
        last={lastSync(runs, "github")}
      >
        <GithubForm
          host={s.githubHost}
          auth={s.githubAuth}
          repos={s.githubRepos}
          saved={hasSecret("githubToken")}
          last={lastSync(runs, "github")}
        />
      </ConnectionCard>
      <LanguageModel url={s.llmUrl} saved={hasSecret("llmKey")} model={s.llmModel} failed={!!s.llmFailed} />
      <GoogleCard clientId={s.googleClientId} ended={!!s.googleExpired} />
      <ConnectionCard
        id="brain"
        name="Brain"
        icon={<BrainIcon />}
        connected={!!s.brainRepo && s.brainHost === s.githubHost}
      >
        <BrainForm repo={s.brainRepo ?? ""} />
      </ConnectionCard>
    </ul>
  );
}

/** Connected once a sign-in has tokens; "Sign-in expired" only when a working sign-in was ended by Google. */
function GoogleCard({ clientId, ended }: { clientId: string; ended: boolean }) {
  const connected = !!clientId && hasSecret("googleRefresh", "live");
  const expired = !!clientId && !connected && ended;
  return (
    <ConnectionCard
      id="google"
      name="Google Calendar"
      icon={<CalendarIcon />}
      connected={connected}
      note={connected ? "Connected" : expired ? "Sign-in expired" : "Not connected"}
    >
      <GoogleForm clientId={clientId} saved={hasSecret("googleSecret", "live")} connected={connected} />
    </ConnectionCard>
  );
}

function LanguageModel({ url, saved, model, failed }: { url: string; saved: boolean; model: string; failed: boolean }) {
  return (
    <ConnectionCard
      id="llm"
      name="LiteLLM"
      icon={<LiteLLMIcon />}
      connected={!!url}
      note={url && failed ? "Check failed" : undefined}
    >
      <LlmForm url={url} saved={saved} model={model} />
      {url && (
        <div className="mt-3">
          <ActionButton action={removeLlm} pendingLabel="Disconnecting…">
            Disconnect
          </ActionButton>
        </div>
      )}
    </ConnectionCard>
  );
}

function WordsPanel({ choice, live, mode }: { choice: WordsModel; live: "live" | "after"; mode: Mode }) {
  return (
    <div className="min-w-0">
      <fieldset className="flex min-w-0 flex-wrap items-center gap-2">
        <legend className="mb-2 font-medium">Words</legend>
        {(
          [
            ["fast", "Fast"],
            ["accurate", "Accurate (10× slower)"],
          ] as const
        ).map(([v, label]) => (
          <ActionButton
            key={v}
            action={saveWordsModel.bind(null, mode, v)}
            kind={choice === v ? "primary" : "plain"}
            aria-pressed={choice === v}
            pendingLabel="Saving…"
          >
            {label}
          </ActionButton>
        ))}
      </fieldset>
      <fieldset className="mt-4 flex min-w-0 flex-wrap items-center gap-2">
        <legend className="mb-2 font-medium">Write</legend>
        {(
          [
            ["live", "While recording"],
            ["after", "After recording"],
          ] as const
        ).map(([v, label]) => (
          <ActionButton
            key={v}
            action={saveLiveWords.bind(null, mode, v)}
            kind={live === v ? "primary" : "plain"}
            aria-pressed={live === v}
            pendingLabel="Saving…"
          >
            {label}
          </ActionButton>
        ))}
      </fieldset>
    </div>
  );
}

/** Voices Troop has learnt from names the lead gave. Kept here only; nothing is sent. */
function RememberedVoices({ mode }: { mode: Mode }) {
  const people = rememberedVoices();
  const stored = hasPrints();
  const info = (
    <Info label="About remembered voices">
      Kept on this computer only and never sent. Troop keeps a voice print of each voice in a recording, and
      remembers the person when you name it as a team member or a guest. Delete all also deletes the prints of voices
      with no name, which otherwise stay until their meeting is deleted.
    </Info>
  );
  return (
    <Section title="Remembered voices" value={people.length}>
      {people.length > 0 ? (
        <ul className="max-h-80 min-w-0 divide-y divide-line overflow-y-auto">
          {people.map((p) => (
            <li key={p.id} className="flex flex-wrap items-center gap-x-3 py-2">
              <span className="min-w-0 flex-1 break-words">{p.name}</span>
              <span className="text-dim">
                from {p.meetings} {p.meetings === 1 ? "meeting" : "meetings"}
              </span>
              <ActionButton
                action={forgetVoice.bind(null, mode, p.id)}
                pendingLabel="Deleting…"
                aria-label={`Delete the remembered voice of ${p.name}`}
              >
                Delete
              </ActionButton>
            </li>
          ))}
        </ul>
      ) : (
        <div className="flex items-center gap-2">
          <p className="text-dim">{stored ? "No team member voices yet" : "No voices are remembered yet."}</p>
          {!stored && info}
        </div>
      )}
      {stored && (
        <div className="mt-4 flex items-center gap-2">
          <ActionButton action={forgetVoices.bind(null, mode)} pendingLabel="Deleting…">
            Delete all
          </ActionButton>
          {info}
        </div>
      )}
    </Section>
  );
}

function WorkingWeek({ workWeek, mode }: { workWeek: number[]; mode: Mode }) {
  return (
    <Section title="Working week" value={weekText(workWeek)}>
      <SaveForm action={saveWorkWeek.bind(null, mode)}>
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
                defaultChecked={workWeek.includes(i)}
                className="size-4 accent-ink"
              />
              <span aria-hidden>{name.slice(0, 3)}</span>
              <span className="sr-only">{name}</span>
            </label>
          ))}
        </fieldset>
      </SaveForm>
    </Section>
  );
}

/** Only the holidays added by hand are listed; computed Hebrew days have no remove button. */
function Holidays({ holidays, hebrew, mode }: { holidays: Holiday[]; hebrew: boolean; mode: Mode }) {
  const added = holidays.length ? `${holidays.length} added` : "none added";
  return (
    <Section title="Holidays" value={hebrew ? `${added}, Hebrew holidays on` : added}>
      <SaveForm action={saveHebrewHolidays.bind(null, mode)} className="mb-6">
        <div className="flex items-center gap-2">
          <label className="flex min-h-10 w-fit cursor-pointer items-center gap-2 rounded-md border border-line px-3 has-checked:border-ink has-checked:bg-sunk">
            <input type="checkbox" name="hebrewHolidays" defaultChecked={hebrew} className="size-4 accent-ink" />
            <span>Show Hebrew holidays (Israel)</span>
          </label>
          <Info label="About Hebrew holidays">
            Days off count as holidays. Eves, Hanukkah and similar days only get a label.
          </Info>
        </div>
      </SaveForm>
      <div className="grid items-start gap-6 lg:grid-cols-2">
        <SaveForm action={addHoliday.bind(null, mode)} label="Add holiday" reset>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field
              label="Date"
              htmlFor="holiday-day"
              info={<Info label="About holidays">Days nobody works. They are left out of durations and capacity.</Info>}
            >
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
                  action={removeHoliday.bind(null, mode, h.day)}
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
  );
}

/** How many tickets the last sync could read from the picked field, and the values it could not. */
function ReadSummary({ issues }: { issues: Issue[] }) {
  const read = issues.filter((i) => typeof i.estimate === "number").length;
  const unread = new Map<string, number>();
  for (const i of issues) {
    if (i.estimateText) unread.set(i.estimateText, (unread.get(i.estimateText) ?? 0) + 1);
  }
  const top = [...unread].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, 20);
  return (
    <div className="mt-4 text-sm text-dim">
      <p>
        Read {read} of {plural(issues.length, "ticket")}
      </p>
      {top.length > 0 && (
        <p className="break-words">
          Could not read:{" "}
          {top.map(([value, n], i) => (
            <Fragment key={value}>
              {i > 0 && ", "}
              <bdi>{value}</bdi> ({n})
            </Fragment>
          ))}
        </p>
      )}
    </div>
  );
}

function EstimateField({ settings: s, issues, mode }: { settings: Settings; issues: Issue[]; mode: Mode }) {
  const fields = fieldLabels(s.jiraFields ?? []);
  const picked = s.estimateField ?? null;
  return (
    <Section title="Estimate field" value={picked?.name ?? "none"}>
      <EstimateFieldForm
        options={fields.map((f) => f.label)}
        value={fields.find((f) => f.id === picked?.id)?.label ?? ""}
        connected={connectedSources().includes("jira")}
        action={saveEstimateField.bind(null, mode)}
      />
      {picked && s.estimateReadId === picked.id && <ReadSummary issues={issues} />}
    </Section>
  );
}

function HistoryWindow({ days, mode }: { days: number; mode: Mode }) {
  return (
    <Section title="History window" value={`${days} days`}>
      <OpenOnHash id="historyDays">
        <SaveForm action={saveHistory.bind(null, mode)} className="max-w-xs">
          <Field
            label="How far back to look"
            htmlFor="historyDays"
            info={<Info label="After changing">Sync again after widening it.</Info>}
          >
            <select id="historyDays" name="historyDays" defaultValue={days} className={inputClass}>
              {[30, 60, 90, 180].map((n) => (
                <option key={n} value={n}>
                  {n} days
                </option>
              ))}
            </select>
          </Field>
        </SaveForm>
      </OpenOnHash>
    </Section>
  );
}

/** Names the lead can pick as themselves: active team members and guests. */
function pickNames(): string[] {
  const members = listMembers();
  return [
    ...new Set([
      ...members.filter((x) => x.active).map((x) => memberName(x, members)),
      ...listGuests().map((g) => g.name),
    ]),
  ];
}

export default function Page() {
  const mode = getMode();
  const snapshot = loadSnapshot();
  const { settings: s, issues, transitions } = snapshot;
  const seen = [...new Set([...issues.map((i) => i.status), ...transitions.flatMap((t) => [t.from, t.to])])]
    .filter(Boolean)
    .sort();
  const unlisted = unlistedStatuses(snapshot);
  const model = s.wordsModel === "accurate" ? "Accurate" : "Fast";
  const timing = s.liveWords === "after" ? "after recording" : "while recording";
  const transcript = `${model}, ${timing}`;
  const words = listTeamWords(mode);
  const me = leadOf(s.me, snapshot.members)?.name ?? "";
  const guests = listGuests();

  return (
    // Keyed so forms drop their typed values when the data set changes.
    <Fragment key={mode}>
      <PageHead title="Settings" />
      <Tabs
        label="Settings sections"
        tabs={[
          { id: "connections", label: "Connections", content: <Connections mode={mode} settings={s} /> },
          {
            id: "meetings",
            label: "Meetings",
            content: (
              <div>
                <Section title="Transcript" value={transcript}>
                  <WordsPanel choice={s.wordsModel} live={s.liveWords ?? "live"} mode={mode} />
                </Section>
                <Section title="Team words" value={words.length}>
                  <TeamWords words={words} mode={mode} />
                </Section>
                <Section title="Jira tasks">
                  <TaskSettings
                    how={s.taskHow}
                    title={s.taskTitle}
                    body={s.taskBody}
                    project={s.taskProject}
                    type={s.taskType}
                    lang={s.taskLang}
                    projects={s.jiraProjects}
                    action={saveTaskSettings.bind(null, mode)}
                  />
                </Section>
                <Section title="Your name" value={<bdi>{me || "none"}</bdi>}>
                  <WhoAmI from={mode} names={pickNames()} current={me} label="Your name" visibleLabel={false} />
                </Section>
                <Section title="Guests" value={guests.length}>
                  <Guests guests={guests} mode={mode} />
                </Section>
                <RememberedVoices mode={mode} />
              </div>
            ),
          },
          {
            id: "workflow",
            label: "Workflow",
            content: (
              <div>
                {unlisted.length > 0 && (
                  <p className="mb-4 rounded-md bg-warn-soft px-3 py-2 break-words">
                    <span className="font-semibold">Not in any stage:</span>{" "}
                    {unlisted.map((u, i) => (
                      <Fragment key={u.status}>
                        {i > 0 && ", "}
                        <bdi>{u.status}</bdi> ({u.tickets} {u.tickets === 1 ? "ticket" : "tickets"})
                      </Fragment>
                    ))}
                  </p>
                )}
                <Section
                  title="Workflow stages"
                  value={`work starts at ${s.devStatuses[0] ?? "none"}, ends at ${s.doneStatuses[0] ?? "none"}`}
                >
                  <StagesForm initial={s} seen={seen} page={mode} />
                </Section>
                <WorkingWeek workWeek={s.workWeek} mode={mode} />
                <Holidays holidays={listHolidays()} hebrew={s.hebrewHolidays} mode={mode} />
                <HistoryWindow days={s.historyDays} mode={mode} />
                <EstimateField settings={s} issues={issues} mode={mode} />
              </div>
            ),
          },
          { id: "data", label: "Data", content: <DataPanel mode={mode} /> },
        ]}
      />
      <UpdatePanel />
    </Fragment>
  );
}

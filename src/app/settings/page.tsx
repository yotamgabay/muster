import type { Metadata } from "next";
import { cookies } from "next/headers";
import { Fragment, type ReactNode } from "react";
import { DemoNotice } from "@/components/shell-context";
import { Field, Info, inputClass } from "@/components/ui";
import { UpdatePanel } from "@/components/update";
import { formatDay } from "@/lib/dates";
import {
  connectedSources,
  getMode,
  hasSecret,
  lastGoodSyncs,
  lastSyncs,
  listHolidays,
  listMembers,
  loadSnapshot,
  type Mode,
} from "@/lib/db";
import { LANG_COOKIE, type Lang, parseLang } from "@/lib/lang";
import { leadOf } from "@/lib/meetings/mine";
import { hasPrints, listGuests, listTeamWords, rememberedVoices } from "@/lib/meetings/store";
import { memberName } from "@/lib/member-name";
import { unlistedStatuses } from "@/lib/metrics";
import type { Holiday, Issue, Settings, SyncRun, WordsModel } from "@/lib/types";
import { en } from "@/strings/en";
import { he } from "@/strings/he";
import { WhoAmI } from "../meetings/who-am-i";
import {
  addHoliday,
  disconnect,
  disconnectGoogle,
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
import { BrainForm, BrainOff } from "./brain-form";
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
import { type SettingsItem, SettingsScreen } from "./screen";
import { StagesForm } from "./stages";
import { TaskSettings } from "./task-settings";
import { TeamWords } from "./team-words";

export const metadata: Metadata = { title: "Settings" };

type Words = typeof en.settings;

const locale = (lang: Lang) => (lang === "he" ? "he-IL" : "en-GB");

/** "Sun to Thu" for an unbroken run (which may wrap past Saturday), else the days listed. */
function weekText(days: number[], t: Words["week"]) {
  const short = (d: number) => t.short[d % 7] ?? "";
  if (days.length === 7) return t.every;
  const starts = days.filter((d) => !days.includes((d + 6) % 7));
  const [start] = starts;
  if (days.length > 2 && starts.length === 1 && start !== undefined)
    return t.range(short(start), short(start + days.length - 1));
  return days.map(short).join(", ");
}

/** "2 minutes ago", in the page's language. */
function ago(at: string, lang: Lang) {
  const minutes = Math.max(0, Math.floor((Date.now() - Date.parse(at)) / 60_000));
  const f = new Intl.RelativeTimeFormat(lang, { numeric: "always" });
  if (minutes < 60) return f.format(-minutes, "minute");
  if (minutes < 24 * 60) return f.format(-Math.floor(minutes / 60), "hour");
  return f.format(-Math.floor(minutes / (24 * 60)), "day");
}

function DataPanel({ mode, t }: { mode: Mode; t: Words }) {
  return (
    <fieldset className="flex min-w-0 flex-wrap items-center gap-2">
      <legend className="sr-only">{t.data.legend}</legend>
      {(
        [
          ["demo", t.data.demo],
          ["live", t.data.live],
        ] as const
      ).map(([m, label]) => (
        <ActionButton
          key={m}
          action={switchMode.bind(null, m)}
          kind={mode === m ? "primary" : "plain"}
          aria-pressed={mode === m}
          pendingLabel={t.switching}
        >
          {label}
        </ActionButton>
      ))}
    </fieldset>
  );
}

function lastSync(runs: SyncRun[], source: SyncRun["source"], lang: Lang): LastSync | null {
  const r = runs.find((x) => x.source === source);
  if (!r) return null;
  const at = new Date(r.finishedAt).toLocaleString(locale(lang), {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });
  return { ok: r.ok, message: r.message, at };
}

/** A title and what belongs to it: the panes that are not connections. */
function Pane({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-[30px]">
      <h1 className="text-[30px] font-semibold leading-[1.2] tracking-[-0.015em]">{title}</h1>
      <div>{children}</div>
    </div>
  );
}

/** The five connections, in the order of the list. */
function connections(mode: Mode, s: Settings, t: Words, lang: Lang): SettingsItem[] {
  if (mode === "demo") {
    return (["jira", "github", "llm", "google", "brain"] as const).map((id) => ({
      id,
      title: t.names[id],
      status: t.notConnected,
      warn: true,
      content: (
        <div className="flex flex-col gap-[30px]">
          <h1 className="text-[30px] font-semibold leading-[1.2] tracking-[-0.015em]">{t.names[id]}</h1>
          <p className="max-w-[60ch] text-[17px]">{t.summary[id]}</p>
          <div className="flex flex-wrap items-center gap-2.5">
            <ActionButton
              action={switchMode.bind(null, "live")}
              kind="primary"
              className="min-h-11"
              pendingLabel={t.switching}
            >
              {t.switchOwn}
            </ActionButton>
          </div>
        </div>
      ),
    }));
  }
  const runs = lastSyncs();
  const good = lastGoodSyncs();
  const sources = connectedSources();
  const labels = { connect: t.connect, disconnect: t.disconnect, manage: t.manage };
  const off = (action: typeof removeLlm) => (
    <ActionButton action={action} className="min-h-11" pendingLabel={t.disconnecting}>
      {t.disconnect}
    </ActionButton>
  );
  const item = (id: keyof Words["names"], connected: boolean, problem: string | null, content: ReactNode) => ({
    id,
    title: t.names[id],
    status: problem ?? (connected ? t.connected : t.notConnected),
    warn: !!problem || !connected,
    content,
  });
  const syncProblem = (source: SyncRun["source"]) =>
    sources.includes(source) && runs.some((r) => r.source === source && !r.ok) ? t.syncFailed : null;

  const jiraSynced = good.find((r) => r.source === "jira");
  const google = !!s.googleClientId && hasSecret("googleRefresh", "live");
  const expired = !!s.googleClientId && !google && !!s.googleExpired;
  const brain = !!s.brainRepo && s.brainHost === s.githubHost && (s.githubAuth === "cli" || hasSecret("githubToken"));

  return [
    item(
      "jira",
      sources.includes("jira"),
      syncProblem("jira"),
      <ConnectionCard
        name={t.names.jira}
        who={
          s.jiraProjects.length
            ? t.who.jira(s.jiraProjects, jiraSynced ? ago(jiraSynced.finishedAt, lang) : null)
            : undefined
        }
        summary={t.summary.jira}
        connected={sources.includes("jira")}
        labels={labels}
        disconnect={off(disconnect.bind(null, "jira"))}
      >
        <JiraForm
          site={s.jiraSite}
          email={s.jiraEmail}
          projects={s.jiraProjects}
          boardId={s.jiraBoardId}
          saved={hasSecret("jiraToken")}
          last={lastSync(runs, "jira", lang)}
        />
      </ConnectionCard>,
    ),
    item(
      "github",
      sources.includes("github"),
      syncProblem("github"),
      <ConnectionCard
        name={t.names.github}
        who={s.githubRepos.length ? t.who.github(s.githubRepos.length) : undefined}
        summary={t.summary.github}
        connected={sources.includes("github")}
        labels={labels}
        disconnect={off(disconnect.bind(null, "github"))}
      >
        <GithubForm
          host={s.githubHost}
          auth={s.githubAuth}
          repos={s.githubRepos}
          saved={hasSecret("githubToken")}
          last={lastSync(runs, "github", lang)}
        />
      </ConnectionCard>,
    ),
    item(
      "llm",
      !!s.llmUrl,
      s.llmUrl && s.llmFailed ? t.checkFailed : null,
      <ConnectionCard
        id="llm"
        name={t.names.llm}
        who={t.who.llm}
        summary={t.summary.llm}
        connected={!!s.llmUrl}
        labels={labels}
        disconnect={off(removeLlm)}
      >
        <LlmForm url={s.llmUrl} saved={hasSecret("llmKey")} model={s.llmModel} />
      </ConnectionCard>,
    ),
    item(
      "google",
      google,
      expired ? t.signInExpired : null,
      <ConnectionCard
        id="google"
        name={t.names.google}
        who={t.who.google}
        summary={t.summary.google}
        connected={google}
        labels={labels}
        disconnect={off(disconnectGoogle)}
      >
        <GoogleForm clientId={s.googleClientId} saved={hasSecret("googleSecret", "live")} connected={google} />
      </ConnectionCard>,
    ),
    item(
      "brain",
      brain,
      null,
      <ConnectionCard
        id="brain"
        name={t.names.brain}
        who={t.who.brain}
        summary={t.summary.brain}
        connected={brain}
        labels={labels}
        disconnect={<BrainOff />}
      >
        <BrainForm repo={s.brainRepo ?? ""} connected={brain} />
      </ConnectionCard>,
    ),
  ];
}

function WordsPanel({ choice, live, mode, t }: { choice: WordsModel; live: "live" | "after"; mode: Mode; t: Words }) {
  return (
    <div className="min-w-0">
      <fieldset className="flex min-w-0 flex-wrap items-center gap-2">
        <legend className="sr-only">{t.words.legend}</legend>
        {(
          [
            ["fast", t.words.fast],
            ["accurate", t.words.accurateSlow],
          ] as const
        ).map(([v, label]) => (
          <ActionButton
            key={v}
            action={saveWordsModel.bind(null, mode, v)}
            kind={choice === v ? "primary" : "plain"}
            aria-pressed={choice === v}
            pendingLabel={t.saving}
          >
            {label}
          </ActionButton>
        ))}
      </fieldset>
      <fieldset className="mt-4 flex min-w-0 flex-wrap items-center gap-2">
        <legend className="sr-only">{t.words.write}</legend>
        {(
          [
            ["live", t.words.live],
            ["after", t.words.after],
          ] as const
        ).map(([v, label]) => (
          <ActionButton
            key={v}
            action={saveLiveWords.bind(null, mode, v)}
            kind={live === v ? "primary" : "plain"}
            aria-pressed={live === v}
            pendingLabel={t.saving}
          >
            {label}
          </ActionButton>
        ))}
      </fieldset>
    </div>
  );
}

/** Voices Troop has learnt from names the lead gave. Kept here only; nothing is sent. */
function RememberedVoices({ mode, t }: { mode: Mode; t: Words }) {
  const people = rememberedVoices();
  const stored = hasPrints();
  const info = <Info label={t.voices.about}>{t.voices.aboutText}</Info>;
  return (
    <Section title={t.voices.title} value={people.length}>
      {people.length > 0 ? (
        <ul className="max-h-80 min-w-0 divide-y divide-line overflow-y-auto">
          {people.map((p) => (
            <li key={p.id} className="flex flex-wrap items-center gap-x-3 py-2">
              <span className="min-w-0 flex-1 break-words">
                <bdi>{p.name}</bdi>
              </span>
              <span className="text-dim">{t.voices.from(p.meetings)}</span>
              <ActionButton
                action={forgetVoice.bind(null, mode, p.id)}
                pendingLabel={t.deleting}
                aria-label={t.voices.deleteOf(p.name)}
              >
                {t.delete}
              </ActionButton>
            </li>
          ))}
        </ul>
      ) : (
        <div className="flex items-center gap-2">
          <p className="text-dim">{stored ? t.voices.noTeam : t.voices.empty}</p>
          {!stored && info}
        </div>
      )}
      {stored && (
        <div className="mt-4 flex items-center gap-2">
          <ActionButton action={forgetVoices.bind(null, mode)} pendingLabel={t.deleting}>
            {t.voices.deleteAll}
          </ActionButton>
          {info}
        </div>
      )}
    </Section>
  );
}

function WorkingWeek({ workWeek, mode, t }: { workWeek: number[]; mode: Mode; t: Words }) {
  return (
    <Section title={t.week.title} value={weekText(workWeek, t.week)}>
      <SaveForm action={saveWorkWeek.bind(null, mode)}>
        <fieldset className="flex flex-wrap gap-2">
          <legend className="sr-only">{t.week.legend}</legend>
          {t.week.days.map((name, i) => (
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
              <span aria-hidden>{t.week.short[i]}</span>
              <span className="sr-only">{name}</span>
            </label>
          ))}
        </fieldset>
      </SaveForm>
    </Section>
  );
}

/** Only the holidays added by hand are listed; computed Hebrew days have no remove button. */
function Holidays({
  holidays,
  hebrew,
  mode,
  t,
  lang,
}: {
  holidays: Holiday[];
  hebrew: boolean;
  mode: Mode;
  t: Words;
  lang: Lang;
}) {
  const added = t.holidays.added(holidays.length);
  return (
    <Section title={t.holidays.title} value={hebrew ? `${added}, ${t.holidays.hebrewOn}` : added}>
      <SaveForm action={saveHebrewHolidays.bind(null, mode)} className="mb-6">
        <div className="flex items-center gap-2">
          <label className="flex min-h-10 w-fit cursor-pointer items-center gap-2 rounded-md border border-line px-3 has-checked:border-ink has-checked:bg-sunk">
            <input type="checkbox" name="hebrewHolidays" defaultChecked={hebrew} className="size-4 accent-ink" />
            <span>{t.holidays.showHebrew}</span>
          </label>
          <Info label={t.holidays.hebrewAbout}>{t.holidays.hebrewText}</Info>
        </div>
      </SaveForm>
      <div className="grid items-start gap-6 lg:grid-cols-2">
        <SaveForm action={addHoliday.bind(null, mode)} label={t.holidays.add} reset>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field
              label={t.holidays.date}
              htmlFor="holiday-day"
              info={<Info label={t.holidays.about}>{t.holidays.aboutText}</Info>}
            >
              <input id="holiday-day" name="day" type="date" className={inputClass} />
            </Field>
            <Field label={t.name} htmlFor="holiday-name">
              <input id="holiday-name" name="name" dir="auto" maxLength={80} className={inputClass} />
            </Field>
          </div>
        </SaveForm>
        {holidays.length > 0 && (
          <ul className="max-h-80 min-w-0 divide-y divide-line overflow-y-auto">
            {holidays.map((h) => (
              <li key={h.day} className="flex flex-wrap items-center gap-x-3 py-2">
                <span className="w-28 shrink-0 text-dim">
                  {formatDay(h.day, { day: "numeric", month: "short", year: "numeric" }, locale(lang))}
                </span>
                <span className="min-w-0 flex-1 break-words">
                  <bdi>{h.name}</bdi>
                </span>
                <ActionButton
                  action={removeHoliday.bind(null, mode, h.day)}
                  pendingLabel={t.removing}
                  aria-label={t.holidays.removeName(h.name)}
                >
                  {t.remove}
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
function ReadSummary({ issues, t }: { issues: Issue[]; t: Words }) {
  const read = issues.filter((i) => typeof i.estimate === "number").length;
  const unread = new Map<string, number>();
  for (const i of issues) {
    if (i.estimateText) unread.set(i.estimateText, (unread.get(i.estimateText) ?? 0) + 1);
  }
  const top = [...unread].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, 20);
  return (
    <div className="mt-4 text-sm text-dim">
      <p>{t.estimate.read(read, issues.length)}</p>
      {top.length > 0 && (
        <p className="break-words">
          {t.estimate.unread}{" "}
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

function EstimateField({
  settings: s,
  issues,
  mode,
  t,
}: {
  settings: Settings;
  issues: Issue[];
  mode: Mode;
  t: Words;
}) {
  const fields = fieldLabels(s.jiraFields ?? []);
  const picked = s.estimateField ?? null;
  return (
    <Section title={t.estimate.title} value={<bdi>{picked?.name ?? t.none}</bdi>}>
      <EstimateFieldForm
        options={fields.map((f) => f.label)}
        value={fields.find((f) => f.id === picked?.id)?.label ?? ""}
        connected={connectedSources().includes("jira")}
        action={saveEstimateField.bind(null, mode)}
      />
      {picked && s.estimateReadId === picked.id && <ReadSummary issues={issues} t={t} />}
    </Section>
  );
}

function HistoryWindow({ days, mode, t }: { days: number; mode: Mode; t: Words }) {
  return (
    <Section title={t.history.title} value={t.history.days(days)}>
      <OpenOnHash id="historyDays">
        <SaveForm action={saveHistory.bind(null, mode)} className="max-w-xs">
          <Field
            label={t.history.back}
            htmlFor="historyDays"
            info={<Info label={t.history.after}>{t.history.afterText}</Info>}
          >
            <select id="historyDays" name="historyDays" defaultValue={days} className={inputClass}>
              {[30, 60, 90, 180].map((n) => (
                <option key={n} value={n}>
                  {t.history.days(n)}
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

export default async function Page() {
  const lang = parseLang((await cookies()).get(LANG_COOKIE)?.value);
  const t = (lang === "he" ? he : en).settings;
  const mode = getMode();
  const snapshot = loadSnapshot();
  const { settings: s, issues, transitions } = snapshot;
  const seen = [...new Set([...issues.map((i) => i.status), ...transitions.flatMap((x) => [x.from, x.to])])]
    .filter(Boolean)
    .sort();
  const unlisted = unlistedStatuses(snapshot);
  const model = s.wordsModel === "accurate" ? t.words.accurate : t.words.fast;
  const transcript = t.words.value(model, s.liveWords !== "after");
  // Copied: a database row has no prototype, which cannot cross to a client component.
  const words = listTeamWords(mode).map((w) => ({ ...w }));
  const me = leadOf(s.me, snapshot.members)?.name ?? "";
  const guests = listGuests();

  const items: SettingsItem[] = [
    ...connections(mode, s, t, lang),
    {
      id: "meetings",
      title: t.names.meetings,
      content: (
        <Pane title={t.names.meetings}>
          <Section title={t.words.title} value={transcript}>
            <WordsPanel choice={s.wordsModel} live={s.liveWords ?? "live"} mode={mode} t={t} />
          </Section>
          <Section title={t.teamWords.title} value={words.length}>
            <TeamWords words={words} mode={mode} />
          </Section>
          <Section title={t.tasks.title}>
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
          <Section title={t.yourName} value={<bdi>{me || t.none}</bdi>}>
            <WhoAmI from={mode} names={pickNames()} current={me} label={t.yourName} visibleLabel={false} />
          </Section>
          <Section title={t.guests.title} value={guests.length}>
            <Guests guests={guests} mode={mode} />
          </Section>
          <RememberedVoices mode={mode} t={t} />
        </Pane>
      ),
    },
    {
      id: "workflow",
      title: t.names.workflow,
      content: (
        <Pane title={t.names.workflow}>
          {unlisted.length > 0 && (
            <p className="mb-4 rounded-md bg-warn-soft px-3 py-2 break-words">
              <span className="font-semibold">{t.stages.unlisted}</span>{" "}
              {unlisted.map((u, i) => (
                <Fragment key={u.status}>
                  {i > 0 && ", "}
                  <bdi>{u.status}</bdi> ({t.stages.tickets(u.tickets)})
                </Fragment>
              ))}
            </p>
          )}
          <Section
            title={t.stages.title}
            value={<bdi>{t.stages.value(s.devStatuses[0] ?? t.none, s.doneStatuses[0] ?? t.none)}</bdi>}
          >
            <StagesForm initial={s} seen={seen} page={mode} />
          </Section>
          <WorkingWeek workWeek={s.workWeek} mode={mode} t={t} />
          <Holidays holidays={listHolidays()} hebrew={s.hebrewHolidays} mode={mode} t={t} lang={lang} />
          <HistoryWindow days={s.historyDays} mode={mode} t={t} />
          <EstimateField settings={s} issues={issues} mode={mode} t={t} />
        </Pane>
      ),
    },
    {
      id: "data",
      title: t.names.data,
      content: (
        <Pane title={t.names.data}>
          <DataPanel mode={mode} t={t} />
        </Pane>
      ),
    },
  ];

  return (
    // Keyed so forms drop their typed values when the data set changes.
    <Fragment key={mode}>
      <SettingsScreen title={t.title} items={items} footer={<UpdatePanel />} demoNotice={<DemoNotice />} />
    </Fragment>
  );
}

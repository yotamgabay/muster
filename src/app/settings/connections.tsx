"use client";
import { type FormEvent, type ReactNode, useRef, useState } from "react";
import { useStrings } from "@/components/strings";
import { Button, Field, Info, inputClass } from "@/components/ui";
import type { Settings } from "@/lib/types";
import { removeToken, saveGithubConnection, saveJiraConnection } from "./actions";
import { requestCheck, requestSync, Status, useAction } from "./form";

export interface LastSync {
  ok: boolean;
  message: string;
  at: string;
}
type Source = "jira" | "github";

const link = "underline underline-offset-2";

/** The message is left out when the status line above already shows it, so it appears once. */
export function LastSyncLine({ last, shown }: { last: LastSync | null; shown?: string }) {
  const t = useStrings().settings.syncLine;
  if (!last) return <p className="mt-2 text-sm break-words text-dim">{t.notYet}</p>;
  const repeated = last.message === shown;
  return (
    <p className="mt-2 text-sm break-words text-dim">
      {t.last(last.at)}
      {last.ok ? "" : ": "}
      {last.ok ? "" : <span className="font-medium text-accent">{t.failed}</span>}
      {last.ok && !repeated && ": "}
      {!repeated && <bdi>{last.message}</bdi>}
    </p>
  );
}

function TokenField({
  source,
  label,
  saved,
  info,
}: {
  source: Source;
  label: string;
  saved: boolean;
  info?: ReactNode;
}) {
  const t = useStrings().settings;
  return (
    <Field label={label} htmlFor={`${source}-token`} info={info}>
      <input
        id={`${source}-token`}
        name="token"
        type="password"
        dir="ltr"
        autoComplete="off"
        spellCheck={false}
        placeholder={saved ? t.savedKeep : ""}
        className={inputClass}
      />
    </Field>
  );
}

function Connection({
  source,
  save,
  check,
  removable,
  last,
  children,
}: {
  source: Source;
  save: typeof saveJiraConnection;
  check?: boolean;
  removable: boolean;
  last: LastSync | null;
  children: ReactNode;
}) {
  const { pending, waiting, result, run, runSync, busy } = useAction();
  const formRef = useRef<HTMLFormElement>(null);
  const s = useStrings().settings;
  const t = s.connection;
  const clearToken = () => {
    const field = formRef.current?.elements.namedItem("token") as HTMLInputElement | null;
    if (field) field.value = "";
  };
  /** For the buttons beside Save: what is on screen right now. */
  const withForm = (use: (data: FormData) => void) => {
    if (formRef.current) use(new FormData(formRef.current));
  };
  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    run(
      "save",
      () => save(form),
      (r) => {
        if (r.ok) clearToken();
      },
    );
  };
  /** Sync saves what is on screen first, so it never runs against stale settings. Neither is a transition. */
  const sync = () =>
    withForm((form) =>
      runSync("sync", async () => {
        const stored = await save(form);
        if (!stored.ok) return stored;
        clearToken();
        return requestSync(source);
      }),
    );
  return (
    <form ref={formRef} onSubmit={submit} noValidate className="space-y-4">
      {children}
      {removable && (
        <button
          type="button"
          disabled={pending || waiting}
          onClick={() => run("remove", () => removeToken(source))}
          className={`text-sm font-medium ${link}`}
        >
          {t.removeToken}
        </button>
      )}
      <div className="flex flex-wrap gap-2">
        <Button type="submit" kind="primary" disabled={pending || (waiting && !busy("check"))}>
          {busy("save") ? s.saving : s.save}
        </Button>
        <Button disabled={pending || waiting} onClick={sync}>
          {busy("sync") ? t.syncing : t.syncNow}
        </Button>
        {check && (
          <Button
            disabled={pending || waiting}
            onClick={() => withForm((form) => runSync("check", () => requestCheck("github", form)))}
          >
            {busy("check") ? t.checking : t.check}
          </Button>
        )}
      </div>
      <div>
        {busy("sync") && <p className="text-sm text-dim">{t.wait}</p>}
        <Status result={result} />
        <LastSyncLine last={last} shown={result?.message} />
      </div>
    </form>
  );
}

export function JiraForm(p: {
  site: string;
  email: string;
  projects: string[];
  boardId: number | null;
  saved: boolean;
  last: LastSync | null;
}) {
  const t = useStrings().settings.jira;
  return (
    <Connection source="jira" save={saveJiraConnection} removable={p.saved} last={p.last}>
      <Field label={t.site} htmlFor="jira-site">
        <input
          id="jira-site"
          name="site"
          dir="ltr"
          defaultValue={p.site}
          placeholder="yourteam.atlassian.net"
          autoCapitalize="none"
          spellCheck={false}
          className={inputClass}
        />
      </Field>
      <Field label={t.email} htmlFor="jira-email">
        <input
          id="jira-email"
          name="email"
          type="email"
          dir="ltr"
          defaultValue={p.email}
          autoComplete="off"
          className={inputClass}
        />
      </Field>
      <TokenField
        source="jira"
        label={t.token}
        saved={p.saved}
        info={
          <Info label={t.tokenHelp}>
            <a
              className={link}
              href="https://id.atlassian.com/manage-profile/security/api-tokens"
              target="_blank"
              rel="noreferrer"
            >
              {t.createToken}
            </a>{" "}
            {t.forAccount}
          </Info>
        }
      />
      <Field label={t.projects} htmlFor="jira-projects">
        <input
          id="jira-projects"
          name="projects"
          dir="ltr"
          defaultValue={p.projects.join(", ")}
          placeholder="ABC, WEB"
          autoCapitalize="characters"
          spellCheck={false}
          className={inputClass}
        />
      </Field>
      <details>
        <summary className="text-sm font-medium">{t.more}</summary>
        <div className="mt-3">
          <Field label={t.board} htmlFor="jira-board" info={<Info label={t.boardHelp}>{t.boardText}</Info>}>
            <input
              id="jira-board"
              name="board"
              dir="ltr"
              inputMode="numeric"
              defaultValue={p.boardId ?? ""}
              className={inputClass}
            />
          </Field>
        </div>
      </details>
    </Connection>
  );
}

export function GithubForm(p: {
  host: string;
  auth: Settings["githubAuth"];
  repos: string[];
  saved: boolean;
  last: LastSync | null;
}) {
  const [auth, setAuth] = useState(p.auth);
  const [host, setHost] = useState(p.host);
  const t = useStrings().settings.github;
  const signIn = [
    ["cli", t.cli],
    ["token", t.paste],
  ] as const;
  // Only used to build help text; the server validates the real value.
  const name =
    host
      .trim()
      .replace(/^https:\/\//i, "")
      .split("/")[0] || "github.com";
  return (
    <Connection source="github" save={saveGithubConnection} check removable={auth === "token" && p.saved} last={p.last}>
      <Field label={t.host} htmlFor="github-host" info={<Info label={t.hostHelp}>{t.hostText}</Info>}>
        <input
          id="github-host"
          name="host"
          dir="ltr"
          value={host}
          onChange={(e) => setHost(e.target.value)}
          placeholder="github.yourcompany.com"
          autoCapitalize="none"
          spellCheck={false}
          className={inputClass}
        />
      </Field>
      <Field label={t.repos} htmlFor="github-repos" info={<Info label={t.reposHelp}>{t.reposText}</Info>}>
        <textarea
          id="github-repos"
          name="repos"
          dir="ltr"
          rows={3}
          placeholder={"your-org/your-repo\nyour-org/another-repo"}
          defaultValue={p.repos.join("\n")}
          autoCapitalize="none"
          spellCheck={false}
          className={`${inputClass} py-2`}
        />
      </Field>
      <fieldset>
        <legend className="mb-1 text-sm font-medium">{t.signIn}</legend>
        {signIn.map(([value, label]) => (
          <label key={value} className="flex min-h-8 cursor-pointer items-center gap-2">
            <input
              type="radio"
              name="auth"
              value={value}
              checked={auth === value}
              onChange={() => setAuth(value)}
              className="size-4 shrink-0 accent-ink"
            />
            {label}
          </label>
        ))}
      </fieldset>
      {auth === "cli" ? (
        <div className="flex flex-wrap items-center gap-2">
          <code dir="ltr" className="min-w-0 break-all text-sm">
            gh auth login --hostname {name}
          </code>
          <Info label={t.cliHelp}>
            {t.cliBefore}{" "}
            <a className={link} href="https://cli.github.com" target="_blank" rel="noreferrer">
              cli.github.com
            </a>
            {t.cliAfter}
          </Info>
        </div>
      ) : (
        <TokenField
          source="github"
          label={t.token}
          saved={p.saved}
          info={<Info label={t.tokenHelp}>{t.tokenText(name)}</Info>}
        />
      )}
    </Connection>
  );
}

"use client";
import { type FormEvent, type ReactNode, useRef, useState } from "react";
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
  if (!last) return <p className="mt-2 text-sm break-words text-dim">Not synced yet.</p>;
  const repeated = last.message === shown;
  return (
    <p className="mt-2 text-sm break-words text-dim">
      Last sync {last.at}
      {last.ok ? "" : ": "}
      {last.ok ? "" : <span className="font-medium text-accent">failed. </span>}
      {last.ok && !repeated && ": "}
      {!repeated && last.message}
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
  return (
    <Field label={label} htmlFor={`${source}-token`} info={info}>
      <input
        id={`${source}-token`}
        name="token"
        type="password"
        autoComplete="off"
        spellCheck={false}
        placeholder={saved ? "Saved, leave empty to keep" : ""}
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
          Remove saved token
        </button>
      )}
      <div className="flex flex-wrap gap-2">
        <Button type="submit" kind="primary" disabled={pending || (waiting && !busy("check"))}>
          {busy("save") ? "Saving…" : "Save"}
        </Button>
        <Button disabled={pending || waiting} onClick={sync}>
          {busy("sync") ? "Syncing…" : "Sync now"}
        </Button>
        {check && (
          <Button
            disabled={pending || waiting}
            onClick={() => withForm((form) => runSync("check", () => requestCheck("github", form)))}
          >
            {busy("check") ? "Checking…" : "Check connection"}
          </Button>
        )}
      </div>
      <div>
        {busy("sync") && <p className="text-sm text-dim">This can take a few minutes. Keep this page open.</p>}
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
  return (
    <Connection source="jira" save={saveJiraConnection} removable={p.saved} last={p.last}>
      <Field label="Site" htmlFor="jira-site">
        <input
          id="jira-site"
          name="site"
          defaultValue={p.site}
          placeholder="yourteam.atlassian.net"
          autoCapitalize="none"
          spellCheck={false}
          className={inputClass}
        />
      </Field>
      <Field label="Email" htmlFor="jira-email">
        <input
          id="jira-email"
          name="email"
          type="email"
          defaultValue={p.email}
          autoComplete="off"
          className={inputClass}
        />
      </Field>
      <TokenField
        source="jira"
        label="API token"
        saved={p.saved}
        info={
          <Info label="Token help">
            <a
              className={link}
              href="https://id.atlassian.com/manage-profile/security/api-tokens"
              target="_blank"
              rel="noreferrer"
            >
              Create a token
            </a>{" "}
            for that account.
          </Info>
        }
      />
      <Field label="Project keys" htmlFor="jira-projects">
        <input
          id="jira-projects"
          name="projects"
          defaultValue={p.projects.join(", ")}
          placeholder="ABC, WEB"
          autoCapitalize="characters"
          spellCheck={false}
          className={inputClass}
        />
      </Field>
      <details>
        <summary className="text-sm font-medium">More options</summary>
        <div className="mt-3">
          <Field
            label="Board ID (optional)"
            htmlFor="jira-board"
            info={
              <Info label="Where to find the Board ID">The number after /boards/ in the board&apos;s address.</Info>
            }
          >
            <input
              id="jira-board"
              name="board"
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

const SIGN_IN = [
  ["cli", "Use the GitHub CLI on this computer (recommended)"],
  ["token", "Paste a token"],
] as const;

export function GithubForm(p: {
  host: string;
  auth: Settings["githubAuth"];
  repos: string[];
  saved: boolean;
  last: LastSync | null;
}) {
  const [auth, setAuth] = useState(p.auth);
  const [host, setHost] = useState(p.host);
  // Only used to build help text; the server validates the real value.
  const name =
    host
      .trim()
      .replace(/^https:\/\//i, "")
      .split("/")[0] || "github.com";
  return (
    <Connection source="github" save={saveGithubConnection} check removable={auth === "token" && p.saved} last={p.last}>
      <Field
        label="Host"
        htmlFor="github-host"
        info={<Info label="About the host">github.com, or your company&apos;s GitHub address.</Info>}
      >
        <input
          id="github-host"
          name="host"
          value={host}
          onChange={(e) => setHost(e.target.value)}
          placeholder="github.yourcompany.com"
          autoCapitalize="none"
          spellCheck={false}
          className={inputClass}
        />
      </Field>
      <Field
        label="Repositories"
        htmlFor="github-repos"
        info={<Info label="About repositories">One per line, as owner/repo, or paste its address.</Info>}
      >
        <textarea
          id="github-repos"
          name="repos"
          rows={3}
          placeholder={"your-org/your-repo\nyour-org/another-repo"}
          defaultValue={p.repos.join("\n")}
          autoCapitalize="none"
          spellCheck={false}
          className={`${inputClass} py-2`}
        />
      </Field>
      <fieldset>
        <legend className="mb-1 text-sm font-medium">Sign in</legend>
        {SIGN_IN.map(([value, label]) => (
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
          <code className="min-w-0 break-all text-sm">gh auth login --hostname {name}</code>
          <Info label="GitHub CLI setup">
            No token is stored. Install it from{" "}
            <a className={link} href="https://cli.github.com" target="_blank" rel="noreferrer">
              cli.github.com
            </a>
            , then run this command.
          </Info>
        </div>
      ) : (
        <TokenField
          source="github"
          label="Token"
          saved={p.saved}
          info={
            <Info label="Token help">{`A token from ${name} that can read pull requests on these repositories.`}</Info>
          }
        />
      )}
    </Connection>
  );
}

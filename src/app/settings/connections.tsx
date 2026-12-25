"use client";
import { useRef, type FormEvent, type ReactNode } from "react";
import { Button, Field, inputClass } from "@/components/ui";
import { removeToken, saveGithubConnection, saveJiraConnection, syncNow } from "./actions";
import { Status, useAction } from "./form";

export interface LastSync { ok: boolean; message: string; at: string }
type Source = "jira" | "github";

function Connection({ source, save, saved, last, children }: {
  source: Source; save: typeof saveJiraConnection; saved: boolean; last: LastSync | null; children: ReactNode;
}) {
  const { pending, result, run, busy } = useAction();
  const formRef = useRef<HTMLFormElement>(null);
  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const form = e.currentTarget;
    const data = new FormData(form);
    run("save", () => save(data), (r) => { if (r.ok) (form.elements.namedItem("token") as HTMLInputElement).value = ""; });
  };
  /** Sync saves what is on screen first, so it never runs against stale settings. */
  const sync = () => {
    const form = formRef.current!;
    const data = new FormData(form);
    run("sync", async () => {
      const stored = await save(data);
      if (!stored.ok) return stored;
      (form.elements.namedItem("token") as HTMLInputElement).value = "";
      return syncNow(source);
    });
  };
  const label = source === "jira" ? "API token" : "Token";
  return (
    <form ref={formRef} onSubmit={submit} noValidate className="space-y-4">
      {children}
      <Field label={label} htmlFor={`${source}-token`} hint={saved ? "A token is saved. Leave this empty to keep it." : undefined}>
        <input id={`${source}-token`} name="token" type="password" autoComplete="off" spellCheck={false} placeholder={saved ? "Saved" : ""} className={inputClass} />
      </Field>
      {saved && (
        <button type="button" disabled={pending} onClick={() => run("remove", () => removeToken(source))} className="text-sm font-medium underline underline-offset-2">
          Remove saved token
        </button>
      )}
      <div className="flex flex-wrap gap-2">
        <Button type="submit" kind="primary" disabled={pending}>{busy("save") ? "Saving…" : "Save"}</Button>
        <Button disabled={pending} onClick={sync}>{busy("sync") ? "Syncing…" : "Sync now"}</Button>
      </div>
      <div>
        {busy("sync") && <p className="text-sm text-dim">This can take a few minutes. Keep this page open.</p>}
        <Status result={result} />
        <p className="mt-2 text-sm break-words text-dim">
          {last ? <>Last sync {last.at}: {last.ok ? "" : <span className="font-medium text-accent">failed. </span>}{last.message}</> : "Not synced yet."}
        </p>
      </div>
    </form>
  );
}

export function JiraForm(p: { site: string; email: string; projects: string[]; boardId: number | null; saved: boolean; last: LastSync | null }) {
  return (
    <Connection source="jira" save={saveJiraConnection} saved={p.saved} last={p.last}>
      <Field label="Site" htmlFor="jira-site" hint="Such as yourteam.atlassian.net">
        <input id="jira-site" name="site" defaultValue={p.site} autoCapitalize="none" spellCheck={false} className={inputClass} />
      </Field>
      <Field label="Email" htmlFor="jira-email" hint={<>Create a token for this account at <a className="underline underline-offset-2 break-all" href="https://id.atlassian.com/manage-profile/security/api-tokens" target="_blank" rel="noreferrer">id.atlassian.com/manage-profile/security/api-tokens</a></>}>
        <input id="jira-email" name="email" type="email" defaultValue={p.email} autoComplete="off" className={inputClass} />
      </Field>
      <Field label="Project keys" htmlFor="jira-projects" hint="Comma separated, such as ABC, WEB">
        <input id="jira-projects" name="projects" defaultValue={p.projects.join(", ")} autoCapitalize="characters" spellCheck={false} className={inputClass} />
      </Field>
      <Field label="Board ID (optional)" htmlFor="jira-board" hint="The number after /boards/ in the board's address. Used to list its sprints.">
        <input id="jira-board" name="board" inputMode="numeric" defaultValue={p.boardId ?? ""} className={inputClass} />
      </Field>
    </Connection>
  );
}

export function GithubForm(p: { repos: string[]; saved: boolean; last: LastSync | null }) {
  return (
    <Connection source="github" save={saveGithubConnection} saved={p.saved} last={p.last}>
      <Field label="Repositories" htmlFor="github-repos" hint="One per line, as owner/repo">
        <textarea id="github-repos" name="repos" rows={4} defaultValue={p.repos.join("\n")} autoCapitalize="none" spellCheck={false} className={`${inputClass} py-2`} />
      </Field>
      <p className="text-sm text-dim">
        A <a className="underline underline-offset-2" href="https://github.com/settings/personal-access-tokens/new" target="_blank" rel="noreferrer">fine-grained token</a> with read access to Pull requests, Contents and Metadata on these repositories is enough.
      </p>
    </Connection>
  );
}

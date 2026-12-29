"use client";
import { useState } from "react";
import { Chip, Field, inputClass } from "@/components/ui";
import { fill } from "@/lib/tasks";
import type { TaskLang } from "@/lib/types";
import { dirOf, shown } from "../meetings/shared";
import type { Result } from "./actions";
import { SaveForm } from "./form";

const EXAMPLE = {
  en: {
    title: "Fix the login timeout",
    details: "People are signed out after 5 minutes.",
    meeting: "Sprint retro",
    date: "5 January 2026",
    owner: "Dana",
  },
  he: {
    title: "לתקן את ה-timeout בהתחברות",
    details: "המשתמשים מנותקים אחרי 5 דקות.",
    meeting: "רטרו ספרינט",
    date: "5 בינואר 2026",
    owner: "דנה",
  },
};
const PLACEHOLDERS = ["{title}", "{details}", "{meeting}", "{date}", "{owner}"];

export function TaskSettings({
  how,
  title,
  body,
  project,
  type,
  lang,
  projects,
  action,
}: {
  how: string;
  title: string;
  body: string;
  project: string;
  type: string;
  lang: TaskLang;
  projects: string[];
  action: (form: FormData) => Promise<Result>;
}) {
  const [t, setTitle] = useState(title);
  const [b, setBody] = useState(body);
  const [l, setLang] = useState(lang);
  const [instructions, setHow] = useState(how);
  const values = EXAMPLE[l === "he" ? "he" : "en"];
  const preview = { title: fill(t, values), body: fill(b, values) };
  return (
    <details className="min-w-0 border-b border-line py-4">
      <summary className="py-1 font-semibold">Jira tasks</summary>
      <SaveForm action={action} className="pt-4">
        <div className="grid gap-4">
          <Field label="Instructions" htmlFor="task-how">
            <textarea
              id="task-how"
              name="how"
              rows={3}
              maxLength={2000}
              dir={dirOf(instructions)}
              value={instructions}
              onChange={(e) => setHow(e.target.value)}
              className={`${inputClass} py-2`}
            />
          </Field>
          <div className="flex flex-wrap gap-2">
            {PLACEHOLDERS.map((p) => (
              <Chip key={p}>{p}</Chip>
            ))}
          </div>
          <Field label="Title" htmlFor="task-title">
            <input
              id="task-title"
              name="title"
              maxLength={255}
              dir={dirOf(t)}
              value={t}
              onChange={(e) => setTitle(e.target.value)}
              className={inputClass}
            />
          </Field>
          <Field label="Description" htmlFor="task-body">
            <textarea
              id="task-body"
              name="body"
              rows={4}
              maxLength={5000}
              dir={dirOf(b)}
              value={b}
              onChange={(e) => setBody(e.target.value)}
              className={`${inputClass} py-2`}
            />
          </Field>
          <div className="grid gap-4 sm:grid-cols-3">
            <Field label="Default project" htmlFor="task-project">
              <select id="task-project" name="project" defaultValue={project} className={inputClass}>
                <option value="">First project</option>
                {projects.map((p) => (
                  <option key={p}>{p}</option>
                ))}
              </select>
            </Field>
            <Field label="Issue type" htmlFor="task-type">
              <input id="task-type" name="type" maxLength={80} defaultValue={type} className={inputClass} />
            </Field>
            <Field label="Language" htmlFor="task-lang">
              <select
                id="task-lang"
                name="lang"
                value={l}
                onChange={(e) => setLang(e.target.value as TaskLang)}
                className={inputClass}
              >
                <option value="meeting">As the meeting</option>
                <option value="he">Hebrew</option>
                <option value="en">English</option>
              </select>
            </Field>
          </div>
          <figure aria-label="Preview" className="min-w-0 rounded-lg bg-sunk p-3 break-words">
            <p dir={dirOf(preview.title)} className="font-medium">
              <bdi>{shown(preview.title)}</bdi>
            </p>
            <p dir={dirOf(preview.body)} className="mt-1 whitespace-pre-line">
              {shown(preview.body)}
            </p>
          </figure>
        </div>
      </SaveForm>
    </details>
  );
}

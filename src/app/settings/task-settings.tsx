"use client";
import { useState } from "react";
import { useStrings } from "@/components/strings";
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
  const words = useStrings().settings.tasks;
  const values = EXAMPLE[l === "he" ? "he" : "en"];
  const preview = { title: fill(t, values), body: fill(b, values) };
  return (
    <SaveForm action={action}>
      <div className="grid gap-4">
        <Field label={words.how} htmlFor="task-how">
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
            <Chip key={p}>
              <bdi dir="ltr">{p}</bdi>
            </Chip>
          ))}
        </div>
        <Field label={words.taskTitle} htmlFor="task-title">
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
        <Field label={words.body} htmlFor="task-body">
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
          <Field label={words.project} htmlFor="task-project">
            <select id="task-project" name="project" defaultValue={project} className={inputClass}>
              <option value="">{words.firstProject}</option>
              {projects.map((p) => (
                <option key={p}>{p}</option>
              ))}
            </select>
          </Field>
          <Field label={words.type} htmlFor="task-type">
            <input id="task-type" name="type" dir="auto" maxLength={80} defaultValue={type} className={inputClass} />
          </Field>
          <Field label={words.lang} htmlFor="task-lang">
            <select
              id="task-lang"
              name="lang"
              value={l}
              onChange={(e) => setLang(e.target.value as TaskLang)}
              className={inputClass}
            >
              <option value="meeting">{words.asMeeting}</option>
              <option value="he">{words.he}</option>
              <option value="en">{words.en}</option>
            </select>
          </Field>
        </div>
        <figure aria-label={words.preview} className="min-w-0 rounded-lg bg-sunk p-3 break-words">
          <p dir={dirOf(preview.title)} className="font-medium">
            <bdi>{shown(preview.title)}</bdi>
          </p>
          <p dir={dirOf(preview.body)} className="mt-1 whitespace-pre-line">
            {shown(preview.body)}
          </p>
        </figure>
      </div>
    </SaveForm>
  );
}

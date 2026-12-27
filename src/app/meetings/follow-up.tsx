import Link from "next/link";
import type { ReactNode } from "react";
import { CopyButton } from "@/app/standup/copy";
import { Panel } from "@/components/ui";
import { formatDay } from "@/lib/dates";
import { getMode, type Mode } from "@/lib/db";
import { type OpenPoint, openChanges, openQuestions, openTodos } from "@/lib/meetings/store";
import { Points } from "./points";
import { copied, dirOf, lead, shown } from "./shared";

/** More than this would hide what the last meeting left behind. */
const SHOWN = 8;

function ByMeeting({ points, dirs, from }: { points: OpenPoint[]; dirs: Map<number, "rtl" | "ltr">; from: Mode }) {
  return [...Map.groupBy(points, (p) => p.meetingId)].map(([id, rows]) => {
    const dir = dirs.get(id) ?? "ltr";
    return (
      <div key={id} className="mt-3 first:mt-0">
        <p dir={dir} className="mb-1 text-sm text-dim">
          <Link href={`/meetings/${id}`} className="underline underline-offset-2 hover:text-ink">
            <bdi>{shown(rows[0]?.title ?? "")}</bdi>
          </Link>
          , <bdi>{formatDay(rows[0]?.day ?? "")}</bdi>
        </p>
        <Points
          tick
          remove={false}
          dir={dir}
          from={from}
          rows={rows.map((p) => ({ id: p.id, text: p.text, who: p.who, done: false, source: null }))}
        />
      </div>
    );
  });
}
// A name after a Hebrew text gets the same mark as the screen's full stop, so the stop stays with its sentence.
const line = (p: OpenPoint) => {
  const mark = p.who && dirOf(p.text) === "rtl" ? "\u200f" : "";
  return `- ${lead(copied(p.text), dirOf(p.text))}${p.who ? `${mark} (${p.who})` : ""}`;
};
const asText = (title: string, points: OpenPoint[]) =>
  points.length ? [`${title}\n${points.map(line).join("\n")}`] : [];

/** What to come back to in the next meeting. Nothing when earlier meetings left nothing open, or `empty` when given. */
export function FollowUp({
  title,
  outside,
  className = "",
  empty,
}: {
  title: string;
  /** Only from meetings with other teams, or only from the team's own: the screen may be shared. Both when left out. */
  outside?: boolean;
  className?: string;
  /** Shown instead of nothing when no point is open. */
  empty?: ReactNode;
}) {
  const fits = (p: OpenPoint) => outside === undefined || (p.meetingKind === "outside") === outside;
  const from = getMode();
  const todos = openTodos().filter(fits);
  const lists = [
    { title: "Open questions", points: openQuestions().filter(fits) },
    { title: "What to change", points: openChanges().filter(fits) },
  ].filter((l) => l.points.length);
  if (!todos.length && !lists.length) return empty ?? null;
  const older = todos.slice(SHOWN);
  // One direction per meeting, from all its open points, so a meeting reads the same under every heading.
  const all = [...todos, ...lists.flatMap((l) => l.points)];
  const dirs = new Map(
    [...Map.groupBy(all, (p) => p.meetingId)].map(
      ([id, rows]) => [id, dirOf(rows.map((p) => p.text).join(" "))] as const,
    ),
  );
  return (
    <div className={className}>
      <Panel
        title={title}
        actions={
          <CopyButton
            text={[...asText("To do", todos), ...lists.flatMap((l) => asText(l.title, l.points))].join("\n\n")}
          />
        }
      >
        {todos.length > 0 && (
          <section>
            <h3 className="mb-2 font-medium">Still to do</h3>
            <ByMeeting points={todos.slice(0, SHOWN)} dirs={dirs} from={from} />
            {older.length > 0 && (
              <details className="mt-3">
                <summary className="text-sm font-medium">{older.length} more</summary>
                <div className="mt-3">
                  <ByMeeting points={older} dirs={dirs} from={from} />
                </div>
              </details>
            )}
          </section>
        )}
        {lists.map((l) => (
          <section key={l.title} className="mt-5 border-t border-line pt-5 first:mt-0 first:border-0 first:pt-0">
            <h3 className="mb-2 font-medium">{l.title}</h3>
            <ByMeeting points={l.points} dirs={dirs} from={from} />
          </section>
        ))}
      </Panel>
    </div>
  );
}

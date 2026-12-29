import Link from "next/link";
import type { ReactNode } from "react";
import { CopyButton } from "@/app/standup/copy";
import { Panel } from "@/components/ui";
import { formatDay } from "@/lib/dates";
import { getMode, getSettings, listMembers, type Mode } from "@/lib/db";
import { leadOf } from "@/lib/meetings/mine";
import { listGuests, type OpenPoint, openChanges, openQuestions, openTodos } from "@/lib/meetings/store";
import { memberName } from "@/lib/member-name";
import type { Meeting } from "@/lib/types";
import { Points } from "./points";
import { copied, dirOf, lead, shown } from "./shared";
import { WhoAmI } from "./who-am-i";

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
          rows={rows.map((p) => ({
            id: p.id,
            text: p.text,
            who: p.who,
            done: false,
            source: null,
            mine: p.kind === "todo" ? p.bucket === "mine" : undefined,
          }))}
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

/** A heading and its points, the first `SHOWN` in view and the rest behind "N more". */
function Group({
  title,
  points,
  dirs,
  from,
  quiet = false,
}: {
  title: string;
  points: OpenPoint[];
  dirs: Map<number, "rtl" | "ltr">;
  from: Mode;
  /** Quieter text, for the lists that are not the lead's own. */
  quiet?: boolean;
}) {
  const older = points.slice(SHOWN);
  return (
    <section className={quiet ? "text-sm text-dim" : undefined}>
      <h3 className={quiet ? "mb-2" : "mb-2 font-medium"}>{title}</h3>
      <ByMeeting points={points.slice(0, SHOWN)} dirs={dirs} from={from} />
      {older.length > 0 && (
        <details className="mt-3">
          <summary className="text-sm font-medium">{older.length} more</summary>
          <div className="mt-3">
            <ByMeeting points={older} dirs={dirs} from={from} />
          </div>
        </details>
      )}
    </section>
  );
}

/**
 * What to come back to in the next meeting. Nothing when earlier meetings left nothing open, or `empty` when given.
 * A 1:1's points are shown only to a 1:1 with the same person; a team's or another team's are never shown to a 1:1.
 */
export function FollowUp({
  title,
  meeting,
  className = "",
  empty,
}: {
  title: string;
  /**
   * The meeting the list is for. Team and other-team meetings see only their own kind of points, so the screen may be
   * shared. A 1:1 sees only the points of the same person. Left out, the team's list: never a 1:1's points.
   */
  meeting?: Pick<Meeting, "kind" | "withId" | "withName">;
  className?: string;
  /** Shown instead of nothing when no point is open. */
  empty?: ReactNode;
}) {
  const fits = (p: OpenPoint) => {
    if (!meeting) return p.meetingKind !== "oneonone";
    if (meeting.kind === "oneonone") {
      const same =
        meeting.withId != null
          ? p.withId === meeting.withId
          : meeting.withName !== "" && p.withName === meeting.withName;
      return p.meetingKind === "oneonone" && same;
    }
    return p.meetingKind !== "oneonone" && (p.meetingKind === "outside") === (meeting.kind === "outside");
  };
  const from = getMode();
  const todos = openTodos().filter(fits);
  const mine = todos.filter((p) => p.bucket === "mine");
  const unassigned = todos.filter((p) => p.bucket === "unassigned");
  const others = todos.filter((p) => p.bucket === "others");
  const lists = [
    { title: "Open questions", points: openQuestions().filter(fits) },
    { title: "What to change", points: openChanges().filter(fits) },
  ].filter((l) => l.points.length);
  if (!todos.length && !lists.length) return empty ?? null;
  const members = listMembers();
  const me = leadOf(getSettings().me, members);
  // One direction per meeting, from all its open points, so a meeting reads the same under every heading.
  const all = [...todos, ...lists.flatMap((l) => l.points)];
  const dirs = new Map(
    [...Map.groupBy(all, (p) => p.meetingId)].map(
      ([id, rows]) => [id, dirOf(rows.map((p) => p.text).join(" "))] as const,
    ),
  );
  const names = [
    ...new Set([
      ...members.filter((m) => m.active).map((m) => memberName(m, members)),
      ...listGuests().map((g) => g.name),
    ]),
  ];
  return (
    <div className={className}>
      <Panel
        title={title}
        actions={
          <CopyButton
            text={[
              ...asText("To do", mine),
              ...asText("Unassigned", unassigned),
              ...asText("Others", others),
              ...lists.flatMap((l) => asText(l.title, l.points)),
            ].join("\n\n")}
          />
        }
      >
        {!me && todos.length > 0 && <WhoAmI from={from} names={names} />}
        {mine.length > 0 && <Group title="My to-dos" points={mine} dirs={dirs} from={from} />}
        {unassigned.length > 0 && (
          <div className="mt-5 border-t border-line pt-5 first:mt-0 first:border-0 first:pt-0">
            <Group title="Unassigned" points={unassigned} dirs={dirs} from={from} quiet />
          </div>
        )}
        {others.length > 0 && (
          <div className="mt-5 border-t border-line pt-5 first:mt-0 first:border-0 first:pt-0">
            <Group title="Others" points={others} dirs={dirs} from={from} quiet />
          </div>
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

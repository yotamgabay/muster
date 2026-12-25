import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { CopyButton } from "@/app/standup/copy";
import { Fold, PageHead, Panel } from "@/components/ui";
import { formatDay } from "@/lib/dates";
import { getSettings, listMembers } from "@/lib/db";
import { listModels } from "@/lib/meetings/models";
import { RATE, soundBytes } from "@/lib/meetings/recording";
import { getMeeting, getRecording, jobView, listLines, listPoints, listVoices, voiceName } from "@/lib/meetings/store";
import type { Meeting, MeetingLine, MeetingPoint, PointKind } from "@/lib/types";
import { AddPoint, Points, type Row } from "../points";
import { KIND_LABEL, length, stamp } from "../shared";
import { DeleteButton } from "./delete-button";
import { RecordingPanel } from "./recording";
import { Sound } from "./sound";
import { Summarise } from "./summarise";
import { Voices } from "./voices";

type Props = { params: Promise<{ id: string }> };
const find = async (params: Props["params"]) => {
  const { id } = await params;
  return /^[1-9]\d{0,9}$/.test(id) ? getMeeting(Number(id)) : null;
};
export async function generateMetadata({ params }: Props): Promise<Metadata> {
  return { title: (await find(params))?.title ?? "Meeting" };
}

const GROUPS: { kind: PointKind; title: string; add: string }[] = [
  { kind: "change", title: "What to change", add: "Add a change" },
  { kind: "todo", title: "To do", add: "Add a task" },
  { kind: "decision", title: "Decided", add: "Add a decision" },
];

/** The longest things a voice said are the easiest to recognise someone by. */
function quotes(lines: MeetingLine[], voiceId: number) {
  return lines
    .filter((l) => l.voiceId === voiceId)
    .sort((a, b) => b.text.length - a.text.length)
    .slice(0, 2)
    .map((l) => ({ text: l.text.slice(0, 240), at: l.at }));
}

function asText(m: Meeting, points: MeetingPoint[], who: (p: MeetingPoint) => string) {
  const groups = GROUPS.flatMap((g) => {
    const rows = points.filter((p) => p.kind === g.kind);
    return rows.length
      ? [`${g.title}\n${rows.map((p) => `- ${p.text}${who(p) ? ` (${who(p)})` : ""}`).join("\n")}`]
      : [];
  });
  return [`${m.title}, ${formatDay(m.day)}`, m.summary, ...groups].filter(Boolean).join("\n\n");
}

function TranscriptLines({
  lines,
  names,
  sound,
}: {
  lines: MeetingLine[];
  names: Map<number, string>;
  sound: boolean;
}) {
  return (
    <ol className="grid gap-3">
      {lines.map((l, i) => {
        const who = names.get(l.voiceId) ?? "";
        const same = who === names.get(lines[i - 1]?.voiceId ?? 0);
        return (
          <li
            key={l.n}
            id={`l${l.n}`}
            // Off-screen lines are not laid out, so a two-hour transcript opens at once.
            className="scroll-mt-8 rounded-md [contain-intrinsic-size:auto_4rem] [content-visibility:auto] target:bg-warn-soft"
          >
            {!same && (
              <p className="flex items-baseline gap-2">
                <bdi className="font-medium">{who}</bdi>
                {l.at !== null &&
                  (sound ? (
                    <button
                      type="button"
                      data-at={l.at}
                      aria-label={`Play from ${stamp(l.at)}`}
                      className="text-sm text-dim underline underline-offset-2"
                    >
                      {stamp(l.at)}
                    </button>
                  ) : (
                    <span className="text-sm text-dim">{stamp(l.at)}</span>
                  ))}
              </p>
            )}
            <p dir="auto" className="max-w-[80ch] [overflow-wrap:anywhere]">
              {l.text}
            </p>
          </li>
        );
      })}
    </ol>
  );
}

export default async function MeetingPage({ params }: Props) {
  const m = await find(params);
  if (!m) notFound();
  const members = listMembers();
  const voices = listVoices(m.id);
  const lines = listLines(m.id);
  const points = listPoints(m.id);
  const names = new Map(voices.map((v) => [v.id, voiceName(v, members)]));
  const unnamed = voices.filter((v) => !v.memberId && !v.name);
  const who = (p: MeetingPoint) => (p.kind === "todo" && p.voiceId !== null && names.get(p.voiceId)) || "";
  const row = (p: MeetingPoint): Row => ({
    id: p.id,
    text: p.text,
    note: who(p),
    done: p.done,
    href: p.line === null ? null : `#l${p.line}`,
  });
  const job = jobView(m.id);
  const people = new Set(names.values()).size;
  const rec = getRecording(m.id);
  const bytes = soundBytes(m.id);
  const sound = rec?.state === "done" && bytes > 0;
  const naming = (
    <Voices
      voices={voices.map((v) => ({
        id: v.id,
        label: v.label || "Unknown voice",
        memberId: v.memberId,
        name: v.name,
        quotes: quotes(lines, v.id),
      }))}
      sound={sound}
      team={members.filter((x) => x.active).map((x) => ({ id: x.id, name: x.name }))}
    />
  );
  const whoIsWho = unnamed.length > 0 && (
    <Panel title="Who is who?" note="Pick a name for each voice. Two voices can be the same person.">
      {naming}
    </Panel>
  );
  const writer = (
    <Summarise
      key={job?.state ?? "none"}
      meetingId={m.id}
      job={job}
      offer={job?.state === "running" || !lines.length ? { models: [], problem: "" } : await listModels()}
      preferred={getSettings().summaryModel}
      again={!!m.summary}
      unnamed={unnamed.length > 0}
    />
  );
  const recording = rec && <RecordingPanel rec={rec} seconds={bytes / 2 / RATE} />;
  return (
    <>
      <PageHead
        title={m.title}
        sub={[
          KIND_LABEL[m.kind],
          formatDay(m.day, { weekday: "long", day: "numeric", month: "long" }),
          m.seconds ? length(m.seconds) : "",
          people ? (people === 1 ? "1 voice" : `${people} people`) : "",
        ]
          .filter(Boolean)
          .join(" · ")}
        actions={(m.summary || points.length > 0) && <CopyButton text={asText(m, points, who)} />}
      />
      <div className="grid gap-4">
        {rec && rec.state !== "done" && <Panel title="Recording">{recording}</Panel>}
        {lines.length > 0 && (
          <>
            {!m.summary && whoIsWho}
            <Panel title="Summary">
              {m.summary && !(job?.state === "running") ? (
                <p dir="auto" className="max-w-[75ch] whitespace-pre-line text-base leading-relaxed">
                  {m.summary}
                </p>
              ) : (
                writer
              )}
              {m.summary && m.missed > 0 && (
                <p className="mt-3 text-sm text-dim">
                  The model could not read {m.missed === 1 ? "1 part" : `${m.missed} parts`} of the meeting.
                </p>
              )}
              {m.summary && (
                <p className="mt-3 text-sm text-dim">Written by a language model. Check anything important.</p>
              )}
            </Panel>
            <div className="grid items-start gap-4 lg:grid-cols-3">
              {GROUPS.map((g) => (
                <Panel key={g.kind} title={g.title}>
                  <Points tick={g.kind === "todo"} remove rows={points.filter((p) => p.kind === g.kind).map(row)} />
                  <AddPoint meetingId={m.id} kind={g.kind} label={g.add} />
                </Panel>
              ))}
            </div>
            {m.summary && whoIsWho}
            <Fold title="Transcript" note="Everything that was said">
              {sound && <Sound meetingId={m.id} />}
              <TranscriptLines lines={lines} names={names} sound={sound} />
            </Fold>
            {unnamed.length === 0 && <Fold title="Change the names">{naming}</Fold>}
            {m.summary && job?.state !== "running" && <Fold title="Write the summary again">{writer}</Fold>}
            {rec?.state === "done" && bytes > 0 && <Fold title="Transcribe again">{recording}</Fold>}
          </>
        )}
        <div>
          <DeleteButton meetingId={m.id} />
        </div>
      </div>
    </>
  );
}

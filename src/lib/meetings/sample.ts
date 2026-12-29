import type { DatabaseSync } from "node:sqlite";
import { addDays, today } from "../dates";

const VOICES = ["Alex Moran", "Dana Okafor", "Noor Haddad", ""] as const;
/* voice, second, words */
const LINES: [number, number, string][] = [
  [0, 4, "Let's start with what slowed us down this sprint. Dana, do you want to go first?"],
  [1, 11, "Sure. Reviews. I had two pull requests open for four days and I started new work while I waited."],
  [2, 24, "Same for me. I think we all wait for the same two reviewers."],
  [3, 33, "I also didn't know who to ask, so I just left mine open and hoped someone would see it."],
  [0, 45, "Okay. What if every pull request gets a named reviewer when it opens, and we rotate?"],
  [1, 56, "I like that. Let's agree on it: a named reviewer on every pull request, starting Monday."],
  [2, 68, "The other thing is staging. It was down twice and nobody noticed until a demo."],
  [0, 79, "Noor, could you add an alert for staging this week?"],
  [2, 84, "Yes, I'll do that by Thursday."],
  [3, 92, "Can we also write down how to restart it? I had to ask three people."],
  [0, 101, "Good point. Dana, will you write that page?"],
  [1, 105, "Yes, I'll add it to the wiki."],
  [0, 112, "Great. So: named reviewers, the staging alert and the restart page. Thanks, everyone."],
];
/* kind, words, voice, line */
const POINTS: [string, string, number | null, number][] = [
  ["change", "Give every pull request a named reviewer the moment it opens.", null, 5],
  ["change", "Watch staging, so the team hears about a failure before a demo does.", null, 7],
  ["todo", "Add an alert for staging by Thursday.", 2, 9],
  ["todo", "Write the page on how to restart staging.", 1, 12],
  ["decision", "Every pull request gets a named reviewer, starting Monday.", null, 6],
];

/** One short retro for the sample team. One voice is left without a name, to try naming it. */
export function seedMeeting(d: DatabaseSync) {
  const meeting = d
    .prepare("INSERT INTO meeting (title, day, kind, seconds, summary, time) VALUES (?,?,?,?,?,?)")
    .run(
      "Sprint retro",
      addDays(today(), -3),
      "retro",
      118,
      "Reviews were the biggest delay: pull requests waited for days on the same two people. Staging also failed twice without anyone noticing. The team agreed on named reviewers and shared out two tasks to make staging easier to run.",
      // Sample data: a fixed time, so nothing is made up about a real meeting.
      "10:00",
    ).lastInsertRowid;
  const member = d.prepare("SELECT id FROM member WHERE name=?");
  const voice = d.prepare("INSERT INTO voice (meetingId, label, memberId, name) VALUES (?,?,?,?)");
  const ids = VOICES.map((name, i) => {
    const id = name ? member.get(name)?.id : undefined;
    return voice.run(meeting, `Speaker ${i + 1}`, id === undefined ? null : Number(id), id === undefined ? "" : name)
      .lastInsertRowid;
  });
  const line = d.prepare("INSERT INTO meeting_line (meetingId, n, voiceId, at, text) VALUES (?,?,?,?,?)");
  for (const [i, [who, at, text]] of LINES.entries()) line.run(meeting, i + 1, ids[who] ?? null, at, text);
  const point = d.prepare(
    "INSERT INTO meeting_point (meetingId, kind, text, voiceId, line, auto) VALUES (?,?,?,?,?,1)",
  );
  for (const [kind, text, who, n] of POINTS)
    point.run(meeting, kind, text, who === null ? null : (ids[who] ?? null), n);
}

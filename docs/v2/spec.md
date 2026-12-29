# Troop v2 build spec

Dec 29, 2026

Troop v2 is a redesign of the existing Troop interface: a calm queue layout, with meetings as the main feature. This spec is written for a coding agent working inside the current Troop repository.

## Rules for the coding agent

1. Read the repository first. Find the UI framework, the routing, the state layer, and the existing meeting, Jira, GitHub and presence code. Keep that stack.
2. Before editing, write a short plan that maps each screen below to existing components, endpoints and stored data. List anything the backend does not provide yet.
3. Change the interface, not the working features. Recording, transcription, speaker identification, summaries and integrations must keep working.
4. If a field in the data model is missing, add it with a migration that keeps existing meetings readable. Never fill a gap with fake data.
5. Follow the build order at the end. After each step, run the app, compare it with the design, and run the acceptance checks for that step.
6. All names, tasks and numbers in the design are samples. Do not ship them.

The visual reference is the Troop v2 design (`design-source.txt` in this folder). Its source file, `design-source.txt`, holds the exact markup, sizes and Hebrew strings. Use it as a reference, not as code to paste: it depends on a design tool’s runtime. Where the source and this spec disagree, this spec wins.

## Design tokens

Define these as CSS variables and use them everywhere. No component sets its own colours.

| Token | Light | Dark | Used for |
| --- | --- | --- | --- |
| `--bg` | `#ffffff` | `#1a1723` | Page |
| `--side` | `#f4f2f9` | `#13101b` | Sidebar, timeline panel, quote blocks |
| `--ink` | `#1b1726` | `#efecf6` | Main text |
| `--mut` | `#625c73` | `#a9a2bb` | Secondary text |
| `--line` | `#e5e1ee` | `#302a3e` | Borders and dividers |
| `--acc` | `#6235d9` | `#ab8fff` | Primary action, selection, links |
| `--on` | `#ffffff` | `#17131f` | Text on the accent |
| `--sel` | `#eee8fd` | `#2e254a` | Selected row |
| `--warn` | `#a84300` | `#ffb07a` | Stuck, late, needs attention, recording |
| `--wbg` | `#fdeee2` | `#3b2618` | Background of a warning label |
| `--ok` | `#0c6b6b` | `#72d3c8` | Checked, ready, online |
| `--track` | `#e5e1ee` | `#383148` | Empty part of a bar |
| `--chap` | `#e9e5f2` | `#252031` | Inactive topic on the timeline |

Font: IBM Plex Sans, with IBM Plex Sans Hebrew for Hebrew. Bundle both locally, because the app is self-hosted. Weights are 400, 500 and 600.

| Element | Size | Weight |
| --- | --- | --- |
| Item title in the detail pane | 30px, line height 1.2 | 600 |
| Meeting title | 24px | 600 |
| Section heading (Summary, Tasks) | 18px | 600 |
| Task title, transcript line | 17px | 600, 400 |
| Body | 15px, line height 1.5 | 400 |
| Secondary text | 14px | 400 |
| Smallest text allowed | 13px | 400 |

### Shared parts

- **Button:** at least 44px high, 8px radius, 1px `--line` border. The primary one is filled with `--acc`. One primary button per view.
- **Chip** (owner, due date): 36px high, 18px radius. The selected chip is `--ink` with `--bg` text.
- **Row:** 10 to 12px radius. Hover is half-strength `--sel`; selected is full `--sel`.
- **Avatar:** round, initials, one fixed colour per person, used in lists, timeline lanes and transcript. An unknown person has a dashed outline and a question mark.
- **Moment icons:** task is a checked square, decision is a filled diamond, open question is a circled question mark. Use the same icon on the timeline, in the lists and in the transcript.

No gradients, no shadows on cards, no decorative illustration. Colour always comes with a word or an icon.

## Layout and queue screens

Every screen except Meetings has three columns: a 216px sidebar, a 372px list, and one open item in the remaining space, at most 800px wide. Meetings keeps the sidebar and uses the full width beside it.

**Sidebar, top to bottom:** the `troop.` wordmark, navigation (Today, Meetings, Reviews, Team, Knowledge, Ask Shlomi, Settings), the team with a presence dot, then theme and language switches. While a recording runs, its timer replaces the count beside Meetings on every screen.

| Screen | List | Open item |
| --- | --- | --- |
| Today | Sprint bar with a marker for today, items that need you (most urgent first), then what each person is doing now | Why the item is here, days spent in each stage, the last time it was mentioned in a meeting, actions |
| Reviews | Open pull requests with one line of status | Checks as blocks, approvals as avatars, change size as a bar, most changed files, one action |
| Team | People with presence and points left | This sprint as one bar (done, in progress, not started), open tasks, including checked tasks from meetings |
| Knowledge | Notes with their source | The note, the original quote with a link to its moment, the related code file |
| Ask Shlomi | Recent questions | Answer first, then where it comes from, then the question field |
| Settings | Connections with their status | What Troop uses the connection for, connect or disconnect |

Today must stay short. It holds only things the team lead can act on: stuck tasks, late reviews, work ready to merge, and meeting tasks waiting to be checked. That last row opens the meeting at its first unchecked task.

Shlomi is a small flat icon that appears only beside his answers. Every answer lists its sources. When he has no source, he says he does not know.

## Meetings

After a meeting, the team lead reads the summary, then checks whether Troop understood the tasks people took on. The screen follows that order. Every task, decision and question links to the moment it was said.

### Library

- Header: title, a search over everything ever said, and Record now.
- Next meeting: start time, people, one question still open from an earlier meeting, and Record when it starts.
- Past meetings grouped by day. Each row has the time, title, length and people, a small strip of who spoke when, counts per moment icon, and a status: `4 tasks to check`, `1 voice to name` or `All checked`.
- Searching replaces the list with matching lines: meeting, time, speaker, text. A click opens the meeting at that line.

### Live recording

- Header: title, a running timer in `--warn`, Mark this moment, Stop and summarize.
- Timeline: one lane per speaker, growing as people talk.
- Left: tasks, decisions and questions as they are detected, each with its quote. They cannot be checked until the recording stops.
- Right: the live transcript, which follows the newest line.
- Leaving the screen never stops the recording.
- Stop opens the review. If a recording is too short to summarize, say so and still show what was captured.

### Review: timeline panel

The panel stays visible above two columns that scroll separately.

- Topics across the top. The current one is highlighted, and a click jumps to it.
- One lane per speaker: avatar, name, minutes spoken, and a waveform in that person’s colour. The played part is solid, the rest is 38% opacity. A click on a lane jumps to that time; a click on a name filters the transcript.
- Moment icons under the lanes, at the time they were said. Icons at the same time sit side by side.
- Play, position, speed (1×, 1.5×, 2×), Previous moment, Next moment.
- For an unrecognised voice, ask `Who is Voice 4?` with the likeliest people as buttons. One answer renames the whole meeting and saves the voice for later meetings.

### Review: left column

1. **Summary**, two or three sentences, with Edit.
2. **Tasks from this meeting**, with progress such as `1 of 4 checked`. Each task shows the owner, the task, the due date or `no date said`, and directly below it the exact words, speaker and time.
3. **Decisions**. Each can be saved to Knowledge.
4. **Open questions**. Each can be marked as answered or turned into a task.

### Checking a task

| Action | Result |
| --- | --- |
| Correct | Marks it checked, adds it to the owner’s list in Team, and moves to the next unchecked task |
| Fix | Opens the task text, owner and due date for editing. Saving also marks it checked |
| Choose owner | Replaces Correct when nobody was named. A task cannot be checked without an owner |
| Not a task | Removes it from the list. `Bring back removed items` restores it |
| Check again | Returns a checked task to unchecked and removes it from the owner’s list |
| Also add to Jira | Optional, only on a checked task. Nothing reaches Jira without this click |

The main button in the header is Check next task. When everything is checked it becomes See tasks in Team.

### Review: transcript column

- Lines show avatar, name, time, text, and the icon of any moment taken from that line. Topic names separate the parts.
- Selecting any moment moves the timeline, the left column and the transcript to the same point.
- The current line offers two actions: Add a task from this, for something Troop missed, and Fix text, for a wrong transcription.
- Search filters the lines.

## Data and extraction

The interface needs these shapes. Map them to what the backend already stores, and use its existing names where they exist. Times are seconds from the start of the recording.

```ts
type Meeting = {
  id: string; title: string; startedAt: string; durationSec: number;
  status: 'recording' | 'processing' | 'ready' | 'failed';
  summary: string; summaryEdited: boolean;
  topics: { startSec: number; title: string }[];
  speakers: { id: string; personId: string | null; guesses: string[] }[];
  lines: { id: string; speakerId: string; startSec: number; endSec: number;
           text: string; originalText?: string }[];
  moments: Moment[];
};

type Moment = {
  id: string; kind: 'task' | 'decision' | 'question' | 'mark';
  text: string; lineId: string; atSec: number;
  source: 'ai' | 'user';
  state: 'suggested' | 'checked' | 'dismissed';
  // tasks only
  ownerId?: string | null; due?: string | null; jiraKey?: string | null;
  flag?: 'no_owner' | 'possible_duplicate' | null; duplicateOf?: string;
  // what the model first proposed, kept when a person edits it
  original?: { text: string; ownerId: string | null; due: string | null };
};
```

Save every edit immediately. Checks, fixes and removals must survive a restart.

### Rules for the model that extracts tasks

1. A task is something a person agreed to do or was asked to do. An idea, an opinion or a decision is not a task.
2. Every task points to a real `lineId`. Reject any result whose line does not exist. The interface takes the quote from that line, never from the model.
3. Never guess an owner. If nobody was named or agreed, set `ownerId` to null and `flag` to `no_owner`.
4. Never guess a date. Set `due` only when a date or time was said, and resolve words like tomorrow from the meeting’s date.
5. When two tasks may be the same, keep both and flag the later one as `possible_duplicate`.
6. Write the task as a short instruction that starts with a verb. Keep technical terms in English, in Hebrew text too.
7. Return JSON that matches the schema. If it fails validation, retry once, then show the transcript with a clear message that the tasks could not be read.

Keep `original` whenever someone edits a task. Comparing it with the final version shows how often Troop gets the text, owner or date wrong.

## Hebrew, window sizes and access

- The language switch sets `dir` and `lang` on the root element. Use logical CSS properties (`margin-inline-start`, `inset-inline-end`), never left and right.
- Interface text comes from one string file per language. Jira and GitHub titles stay as written.
- Transcript lines and quotes use `dir="auto"`, so mixed Hebrew and English reads correctly in both modes. In English mode, a Hebrew quote stays right-aligned with its speaker name beside it.
- The timeline runs left to right in both languages, like an audio player.
- Below 900px wide, columns stack and the timeline scrolls sideways inside its panel. Below 780px high, the review page scrolls as a whole and the two lower columns keep 560px.
- Everything works by keyboard with a visible focus ring. Icon-only buttons have a label. Text contrast is at least 4.5:1 in both themes.
- With reduced motion on, jumps are instant.

## Build order and acceptance checks

1. **Tokens, shared parts and sidebar.** Both themes and both languages work on every existing screen before any screen is rebuilt.
2. **Meeting data.** Add the missing fields and the extraction rules. Old meetings still open.
3. **Meeting review.** Timeline, summary, task checking, transcript.
4. **Library and live recording.**
5. **Today, Reviews, Team, Knowledge, Ask Shlomi, Settings.**
6. **Remove the old interface code** once nothing uses it.

### Meetings are done when

- Clicking a task, decision or question moves the timeline, left column and transcript to the same moment, and the audio plays from there.
- Every task shows the exact words it came from, without an extra click.
- Correct moves to the next unchecked task and puts the task in its owner’s list in Team.
- A task without an owner cannot be marked as checked.
- A missed task can be added from any transcript line, and a removed task can be restored.
- Naming an unknown voice updates the lanes, the transcript and the quotes at once, and the same person is recognised in the next recording.
- Nothing is sent to Jira unless someone clicks Also add to Jira.
- Closing and reopening the app keeps every check and edit.
- Moving to another screen during a recording keeps it running and shows its timer.
- A meeting with no tasks, a failed summary and a lost model connection each show a plain message and a next step.

### The rest is done when

- Each screen shows one open item, and Today lists only things that need action.
- No text is cut off or overlapping at 1440 × 900, 1280 × 720 and 800 × 900, in both languages and both themes.
- Existing tests pass, and new tests cover the task states, the extraction validation and the time jumps.
- The final report lists what changed, what the backend still lacks, and any part that differs from this spec.

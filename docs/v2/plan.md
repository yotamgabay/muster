# Troop v2: plan

Follows `spec.md`. The stack stays: Next.js App Router, server actions, SQLite (`node:sqlite`), Tailwind tokens in `globals.css`.

## Screens to existing code

| Screen | Reuses | Stored data |
| --- | --- | --- |
| Sidebar | `components/nav.tsx`, `theme-switch.tsx`, `meetings/recorder-badge.tsx`, `listening.tsx`, `update.tsx`, `palette.tsx` | member, presence |
| Today | `app/page.tsx`, `today.tsx`, `lib/metrics.ts`, `headsup.ts` | issue, transition, pull, meeting_point |
| Reviews | `app/reviews`, `lib/reviews.ts` | pull, pull_activity |
| Team | `app/team`, `app/people`, `app/presence` | member, issue, meeting_point |
| Knowledge | `app/knowledge`, `lib/brain`, `lib/knowledge` | brain_note, knowledge |
| Ask Shlomi | `components/ask-*`, `lib/ask*` | read only |
| Settings | `app/settings` | setting, secret |
| Meetings | `app/meetings`, `lib/meetings`, `worker` | meeting, voice, meeting_line, meeting_point, recording |

Pages the design does not list (Presence, Delivery times, Standup, Planner, 1:1 notes) stay reachable from Team or Today.

## Not in the backend yet

- Topics with a start time.
- Moment state `suggested / checked / dismissed`, source `ai / user`, flags `no_owner / possible_duplicate`, the model's original text, owner and due.
- Due date on a task.
- Line end time and original text of a fixed line (only a whole-meeting word undo exists).
- A mark made while recording; tasks, decisions and questions detected while recording.
- Edited flag on a summary.
- A waveform per speaker (draw it from line times).
- Changed files and check results of a pull request: confirm in the GitHub sync before building Reviews.
- "Next meeting" needs Google Calendar events read.
- Interface strings: the app is English only today.

## Order

1. Tokens and font; sidebar; language switch with string files and logical CSS.
2. Meeting data and extraction rules.
3. Meeting review.
4. Library and live recording.
5. The other screens.
6. Remove old interface code.

One difference from the spec: in step 1 the shell is translated, and each screen gets its Hebrew strings when it is rebuilt, so old screens are not translated twice.

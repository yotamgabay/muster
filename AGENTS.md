# Troop

Self-hosted Next.js (App Router) app for one team lead. SQLite through `node:sqlite`, no ORM, no chart library.

- `src/lib/types.ts` holds the shared contracts. `metrics.ts` and `planner.ts` are pure: Snapshot in, numbers out.
- `src/lib/db.ts`, `src/lib/meetings/store.ts`, `src/lib/knowledge/store.ts` and `src/lib/brain/store.ts` are the only places that touch SQL. Sample and real data live in separate files under `data/`.
- Pages are server components. Mutations are server actions in an `actions.ts` beside the page; validate every argument, then `revalidatePath("/", "layout")`.
- Secrets are server-only: pass `hasSecret()` to the client, never the value.
- Days are local `YYYY-MM-DD` strings; use `src/lib/dates.ts`, never `toISOString()`, to get one.
- Colours come only from the tokens in `globals.css` (`bg-panel`, `text-dim`, `bg-office`...). Default Tailwind colours are switched off.
- Meetings: recordings never leave the computer. The text goes only to the LiteLLM server the lead connected, and only when they ask for a summary (with the team's correct spellings) or ask Shlomi a question. Drafting Jira tasks sends that model the meeting's title and summary, its open points, project names and open ticket titles, only when the lead asks. Jira is written only when the lead presses Create (`sync/jira-create.ts`), never on sample data, and nothing else is ever written to Jira, or to GitHub apart from the approved Brain notes below. An event's title and time go to Google Calendar only on Save (`google.ts` is server only and never runs on sample data). Ask Shlomi's `ask-chat.ts` sends that same server the question, the recent turns, the active member names, today's date and the rows its read-only tools (`ask-tools.ts`) return, including summaries, transcript lines and Knowledge notes. It never reads secrets, voice prints, sound or private 1:1 notes, and writes nothing. 1:1 meetings are never sent to Ask Shlomi or Jira drafting (`ask-tools.ts` leaves them out; `draftTasks` refuses them before any model call). `meetings/ollama.ts` only talks to 127.0.0.1 and hides cloud models.
- Listening (Knowledge page, off by default): sound is heard in memory only by `worker/listen.ts`, and only speech is decoded. A passage is kept as text only when `knowledge/match.ts` finds a team term and a decision or reason in it, never about pay, health, leave, performance or dismissal. Listening sends nothing; a kept note leaves the computer only when Ask Shlomi's chat reads it to answer the lead's question.
- Brain (off until a repository is saved): after a LiteLLM summary of a meeting that is not a 1:1, `brain/propose.ts` sends that same server the transcript lines (voices by number, no names), the team's spellings and the newest 100 approved notes. It never reads 1:1 notes. Only a note the lead approves is written, by `brain/github.ts`, to their own private GitHub repository: its text, quoted line, speaker, time, meeting title and date. A public repository is refused. `brain/gate.ts` blocks pay, sick days, leave, performance, dismissal, keys and passwords. Nothing else is written to GitHub, and sample data writes nothing.
- `src/worker/` runs as its own Node process, so the speech models leave memory when it ends. Node runs those files as they are: relative imports with `.ts`, and types that can simply be erased.
- It runs beside other work on an ordinary laptop: no polling at rest, no heavy dependencies, nothing big kept in memory.
- Statistics always show their sample size. No single score or ranking of people.
- This Next.js version may differ from what you remember. Docs are in `node_modules/next/dist/docs/`.

Checks: `npm run check` (Biome, TypeScript, tests) and `npm run build`. `npm run fix` formats.

- Every push to main publishes a release (`.github/workflows/release.yml`). The worker's files must be copied by `release/pack.mjs`, or installed copies break. The same goes for the install folder's files (`launcher.mjs`, `setup.mjs`, the start scripts). The single download (installer and AppImage, `desktop/`) carries that archive, and a failed installer blocks the release.

Every change, also one made by an assistant working for the owner, goes through the factory or a reviewed pull request. Nothing is pushed straight to main.

<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

<!-- BEGIN:nextjs-agent-upgrade -->

## Next.js upgrade reminders

Upgrade reminders emitted by this project's installed Next.js CLI during `next dev` or `next build` are part of the `experimental.agentUpgrade` workflow. Follow these reminders' instructions while respecting user instructions declining upgrades.

<!-- END:nextjs-agent-upgrade -->

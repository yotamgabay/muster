# Muster

Self-hosted Next.js (App Router) app for one team lead. SQLite through `node:sqlite`, no ORM, no chart library.

- `src/lib/types.ts` holds the shared contracts. `metrics.ts` and `planner.ts` are pure: Snapshot in, numbers out.
- `src/lib/db.ts` is the only place that touches SQL. Sample and real data live in separate files under `data/`.
- Pages are server components. Mutations are server actions in an `actions.ts` beside the page; validate every argument, then `revalidatePath("/", "layout")`.
- Secrets are server-only: pass `hasSecret()` to the client, never the value.
- Days are local `YYYY-MM-DD` strings; use `src/lib/dates.ts`, never `toISOString()`, to get one.
- Colours come only from the tokens in `globals.css` (`bg-panel`, `text-dim`, `bg-office`...). Default Tailwind colours are switched off.
- Statistics always show their sample size. No single score or ranking of people.
- `src/lib/factory` carries out the Rein programs in `rein/`. `store.ts` is its only SQL, agents never get a shell, and only `checks.ts` runs commands. Check programs with `rein check rein/NAME`.
- This Next.js version may differ from what you remember. Docs are in `node_modules/next/dist/docs/`.

Checks: `npm run check` (Biome, TypeScript, tests) and `npm run build`. `npm run fix` formats.

<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

<!-- BEGIN:nextjs-agent-upgrade -->

## Next.js upgrade reminders

Upgrade reminders emitted by this project's installed Next.js CLI during `next dev` or `next build` are part of the `experimental.agentUpgrade` workflow. Follow these reminders' instructions while respecting user instructions declining upgrades.

<!-- END:nextjs-agent-upgrade -->

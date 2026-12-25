# Muster

Self-hosted Next.js (App Router) app for one team lead. SQLite through `node:sqlite`, no ORM, no chart library.

- `src/lib/types.ts` holds the shared contracts. `metrics.ts` and `planner.ts` are pure: Snapshot in, numbers out.
- `src/lib/db.ts` is the only place that touches SQL. Sample and real data live in separate files under `data/`.
- Pages are server components. Mutations are server actions in an `actions.ts` beside the page; validate every argument, then `revalidatePath("/", "layout")`.
- Secrets are server-only: pass `hasSecret()` to the client, never the value.
- Days are local `YYYY-MM-DD` strings; use `src/lib/dates.ts`, never `toISOString()`, to get one.
- Colours come only from the tokens in `globals.css` (`bg-panel`, `text-dim`, `bg-office`...). Default Tailwind colours are switched off.
- Statistics always show their sample size. No single score or ranking of people.
- This Next.js version may differ from what you remember. Docs are in `node_modules/next/dist/docs/`.

Checks: `npm run typecheck`, `npm test`, `npm run build`.

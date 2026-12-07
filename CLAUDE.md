# Hindsight

Next.js app over a Postgres copy of Claude Code transcripts. It browses conversations, searches them, and runs a "meta Claude" that finds skill improvements and new skills.

## Layout

- `app/`: routes. `/` Dashboard (stats and charts), `/conversations` list, `/s/[id]` one conversation, `/skills` (every skill on disk with usage), `/insights` (+ `/insights/proposals/[id]` and its `/backtest`), `/analysis` (+ `/analysis/runs/[id]`), `/runs` sync history. `app/api/*` for the actions.
- `lib/queries.ts`: all SQL reads. `lib/skills.ts`: reads and writes `~/.claude/skills/*/SKILL.md` (Apply and Undo). `lib/skill-snapshots.ts`: versions of `~/.claude/skills`; anything new that writes there must call `takeSnapshot()` first. `lib/db.ts`: pool and `q()`.
- `scripts/db-server.ts`: the built-in database server. `lib/local-db.ts`: which database, starting the built-in one, `tryLock`.
- `scripts/backtest.ts`: replays a skill update against its findings (current vs proposed SKILL.md, every tool call refused by a hook) and judges each; `claude.backtests` / `backtest_cases`. Costs money like the analyser.
- `scripts/analyze.ts`: the analyser (`sessions`, `synthesize`, `rebuild`, `limits`), run with plain `node`. `scripts/ingest.ts`: the sync (`npm run ingest`); both are spawned by the app with `process.execPath`.
- `lib/background.ts` (started from `instrumentation.ts`): picks the time zone from your conversations and runs the nightly sync. `proxy.ts`: localhost-only Host and Origin checks.
- `scripts/ui-check.mjs`: headless Chrome check (see the `ui-check` skill).
- `scripts/demo-data.ts`: made-up history for README screenshots (`docs/screenshots`, steps in `docs/DEVELOPMENT.md`). Never screenshot a real history: this repo is public.
- `db/`: `schema.sql` (applied on every ingest) and `ingest.sql` (staging tables into the archive; `scripts/ingest.ts` fills `:run_id` and `:'full'`).
- `docs/DEVLOG.md`: running gist of what we built and decided. Add an entry with every change.
- `docs/FEATURES.md`: features and edge cases handled, each with the screenshot to take and how to reproduce it. Source for release notes and promo; add a row with every feature or edge case. `/demo` (`lib/demo.ts`) shows live examples of each row from the local DB; add an entry with each row.

## Database

- Schema `claude`. Default is the built-in PGlite (`scripts/db-server.ts`, data in `~/.hindsight/pgdata`, port 54329), started on demand by `databaseUrl()` in `lib/local-db.ts`. A connection string in `DATABASE_URL` or `~/.hindsight/config.json` (Settings › Database) means your own Postgres. Same SQL for both.
- PGlite is one shared session: no advisory locks, `SET`s or temp tables that must stay private to a connection (locks are files, see `tryLock`), and a long transaction blocks every page until it commits.
- Schema changes go in `db/schema.sql` and must stay re-runnable: `ADD COLUMN IF NOT EXISTS`, `CREATE ... IF NOT EXISTS`, and `SELECT claude.sync_enum('claude.<type>', ARRAY[...])` to add enum values. The whole file runs as one statement batch (one transaction), so don't use a new enum value in the same file that adds it. Apply with `npm run ingest` or `psql ... -v ON_ERROR_STOP=1 -f db/schema.sql`.

## Stack gotchas

- Next.js 16 with Cache Components. Request-time data must sit under `<Suspense>` or a `loading.tsx`. `q()` calls `connection()` for you. Route prop types (`PageProps<"/x">`) come from `npx next typegen`; rerun it after adding a route or clearing `.next`.
- Anything in `app/layout.tsx` that reads `usePathname()`/`useSearchParams()` needs a `<Suspense>` boundary or `next build` fails (dev doesn't catch it). Run `npx next build` before shipping layout changes.
- Slow whole-history aggregates: cache them with `"use cache"` + `cacheLife(...)` and query through `qCached` (plain `q` calls `connection()`, which is banned in a cached scope). Pages stay in the browser for 5 minutes (`staleTimes.dynamic`); call `router.refresh()` after anything that changes data.
- A page whose only data comes from cached functions gets prerendered by `next build`, with the builder's data baked in. Start it with `await connection()`.
- New queries that filter or join on a column need an index in `db/schema.sql`; check with `EXPLAIN ANALYZE` for `Seq Scan`.
- shadcn on Base UI: use `render={<Link …/>}` (not `asChild`), and add `nativeButton={false}` when a Button renders a link.
- cmdk with server results needs `shouldFilter={false}` and a controlled `value`, or Enter does nothing.
- Theme: Tailwind `dark` class on `<html>`, set before paint by `themeScript` in `components/theme-toggle.tsx`; change it through `setTheme()`. Chart colours are `--viz-*` tokens in `app/globals.css`, defined for both `:root` and `.dark`.
- **The dev server sometimes serves a stale stylesheet** after `globals.css` or new Tailwind classes change (colours missing, old rules applying). Fix: stop it, `rm -rf .next`, `npx next typegen`, start again.
- Behind Zscaler, start the dev server and npm with `NODE_EXTRA_CA_CERTS` pointing at a PEM of the system roots.
- Dates and numbers: `toLocaleString(undefined, …)`, never a fixed locale or `timeZone`; the server's zone is set at startup (`lib/background.ts`) and SQL day buckets take it as a parameter. `instrumentation.ts` changes need a server restart.
- Lint rules bite: no `setState` directly in effects, no `Date.now()` during render (seed it with `useState(() => Date.now())`), no refs read during render, no components defined inside components.

## Analysis costs money

`scripts/analyze.ts` calls `claude -p` on the user's plan. Anything that runs it (analyse, synthesize, rebuild) spends real usage: estimate first (`sessions --dry-run`, about $0.004 per 1,000 transcript characters) and ask before batch runs. Tests that need a rebuild should use a throwaway skill.

## Working rules

- Commit and push after each piece of work (see the `ship` skill). Short imperative messages, no AI attribution.
- Verify UI changes with the `ui-check` skill before saying they work: both themes, 400px width, no console errors.
- Keep comments to decisions the code can't show.

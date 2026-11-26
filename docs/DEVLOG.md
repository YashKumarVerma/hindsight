# Devlog

A running gist of what we built, what we decided and why, and what's still open. Newest first. Add an entry with every change.

## Open

- **Run Hindsight in production mode.** The dev server is about 8× slower on long conversations. Proposed: `next build` plus a launchd job running `next start` on 3100, rebuilt by the `ship` skill.
- **Move `../db/` into this repo.** The schema, ingest and nightly-install scripts live in a sibling folder, so GitHub has none of the schema changes since the first push (apply columns, `rebuilt_base_md`, `auto` ingest trigger). A fresh clone can't create the database.
- **Conversation list is wider than a 1,440px screen.** Skills, tokens, cost and Analyse need a sideways scroll. Proposed: one-line skills with a "+N", and move duration and replies under the title.
- **Old rebuild summaries talk in first person** ("I made all four edits…"). The prompt is fixed for new ones; regenerating the five existing ones costs about $0.74.
- About 100 conversations are still unanalysed (estimate about $7.40). Only run on request.

## 2026-11-26

- **`/demo` page** (`:demo` in ⌘K): every feature and edge case with live examples queried from your own database, e.g. exactly which conversations Claude's safeguards blocked, the run with failed rows, the biggest diff. Rows in `docs/FEATURES.md` link to `/demo#<id>`. Kept in the app rather than the doc so the public repo never carries conversation titles and links don't go stale.
- **Feature and edge-case catalogue** in `docs/FEATURES.md`: per area, what each feature does, the screenshot to take, and every edge case with how to reproduce it, plus release-note lines. The `ship` skill now adds a row with each change. Found while writing it: evidence quotes are not checked against the message text, only the message id.
- **Safeguard refusals are marked Blocked, not retried.** When Claude's safeguards refuse a conversation (`safeguards flagged this message … [cyber]`), the analyser sets `sessions.analysis_blocked` to the reason and marks it analysed. Every pending queue and count skips blocked conversations, so batch runs stop paying for the same refusal. The list shows an amber "Blocked" (with a filter), the conversation page shows a banner, and Re-analyse still retries once. Backfilled the 4 existing refusals from run 24.
- **Live analysis run page.** Multi-conversation and synthesis runs show N of M (new `analysis_runs.sessions_total`), a segmented progress bar, ETA and rate, totals (elapsed, spent, findings or proposals, workflows, tokens), a "Working on now" strip, and a sortable, filterable table with per-row duration bars. Rows flash when they start or finish. The analyser now runs `claude -p --include-partial-messages` and writes streamed answer and thinking characters to `analysis_calls` every 2 s, so a running call shows "thinking · 4.2k chars" instead of a static spinner. Insights' "Last run" line links to the run page.
- **Faster tab switching.** Measured first: the timeline scanned every tool call and the per-conversation summary view scanned every API response (no indexes), so a conversation took 2.6 s and the Dashboard 1.6 s. Added four read-path indexes in `../db/schema.sql` (timeline query 444 → 51 ms, all-conversation summary 1,088 → 27 ms). Browser now keeps visited pages for 5 minutes (`staleTimes.dynamic = 300`, the sync interval; `router.refresh()` after a sync or action clears them), so going back to a page is instant (Insights 348 → 29 ms, no fetch). Dashboard aggregates run in parallel and are cached for a minute with `"use cache"` + `cacheLife("minutes")` via `qCached` (no `connection()` allowed there): 1.2 s → 0.1 s. Running them uncached in parallel made three full scans of `messages` fight over the Docker Postgres CPU.
- **Production build fixed.** It had never been built: `SearchDialog` reads `usePathname()` in the layout and needed a `<Suspense>` boundary (fallback `SearchButton`). In production a long conversation renders in 0.31 s against 2.47 s on the dev server.
- **⌘: opens straight into commands** (⌘; works too, no Shift needed): the palette opens with `:` typed and the first command selected. Also fixed the palette's uneven padding (8px above the input, 4px below): the shadcn input wrapper dropped its bottom padding.
- **⌘K placeholder types out examples.** On open, the placeholder types sample queries and commands left to right (`:dark`, "a skill you use", `:sync`…), holds, erases and moves on; static under reduced motion. Helper text removed, palette widened to 672px with a 48px input. `CommandInput` got a `groupClassName` prop for the size.
- **Project notes and skills.** Added `CLAUDE.md` (facts and gotchas), this devlog, `scripts/ui-check.mjs`, and two project skills: `ui-check` (headless check of pages in both themes and at phone width) and `ship` (checks, devlog, commit, push).
- **⌘K is quiet until you type.** Opening it shows only the input and one hint line, like Spotlight. Recent-skill results, command aliases and the keyboard footer were noise; the footer now appears only with results.
- **`:` commands in ⌘K.** `:dark`, `:light`, `:system`, `:sync`, `:analyse` (only on a conversation page), `:sidebar`, and page jumps (`:dash`, `:convs`, `:insights`, `:apply`, `:runs`, `:history`). Prefix match, aliases match silently. Command list lives in `components/commands.ts`.
- **Near-realtime sync.** While a tab is visible it asks the server once a minute; the server only starts a sync if the last one began over 5 minutes ago, so several tabs still mean one sync. New ingest trigger `auto`. Each sync takes 35 to 40 s.
- **Navigation reshuffle.** The conversation table moved to Conversations (it used to redirect to the latest chat). The stats page is now Dashboard at `/`; `/dashboard` redirects there. Side padding and a width cap on the list.
- **Dashboard charts.** Calendar heatmap, daily bars with a metric switch, weekday × hour punch card, highlights (busiest day, streak, peak hour, night and weekend share, tools per prompt, words ratio, cache share), projects, models (<1% folded), tools, skills. Plain HTML/CSS charts, no chart library; sequential blue from the dataviz skill's validated ramp. Times in the server's local timezone.
- **Proposal review page.** Each proposal opens at `/insights/proposals/[id]`: title, summary, full-width diff, evidence sidebar with quotes linked to the exact message, and Accept → Apply → Undo in one place, plus previous/next within the same tab. The Insights list became compact cards with a `+N −M` stat.
- **Git-style diffs for every proposal.** Synthesis rebuilds each update into a full SKILL.md right away (one call each, $0.05 to $0.25) so the diff is instant; new skills diff against an empty file for free. The base text is stored (`rebuilt_base_md`) so the diff stays exact if the skill changes later. Backfill of 7 proposals cost $0.74.
- **Apply changes.** Accepted proposals can be rebuilt, diffed, applied to `~/.claude/skills/<name>/SKILL.md`, and undone. Guards: accepted only, skill names can't leave the skills folder, refuse if the file changed since the rebuild, a new skill never overwrites, undo refuses if edited after apply, a rebuild that drops the frontmatter or half the file is rejected. Symlinked skills are written in their target repo.
- **Light and dark mode**, following the OS until you pick. Set before paint, no flash.
- **Repo.** Folder renamed `ui` → `hindsight`, pushed to GitHub under the personal identity (repo-local `user.email` and SSH key over port 443). README added.

## 2026-11-25

- **Name.** Renamed the app to Hindsight.
- **Plan usage.** Every `claude -p` stream carries a `rate_limit_event` with five-hour and weekly utilisation and reset times; we store each reading and forecast when a window runs out. "Check now" is one tiny call.
- **Analyse from the conversation list**, with a live run page (steps, timing against the expected duration, then findings).
- **Leaner analysis prompts.** Successful tool calls are counted, not sent (−36% characters); failed ones stay, trimmed. Includes the current SKILL.md of each skill used.
- **Analysis log.** Every call records tokens, cost, duration and prompt size; the Analysis runs page shows totals, daily spend, priciest calls and an estimate for what's left.
- **The analyser** ("meta Claude"). Pass 1 per conversation: what you did right after a skill ran, corrections and failures, repeatable workflows, each finding with a quote that must match the cited message. Pass 2 (synthesis): merges findings into skill updates and proposes a new skill only when two or more conversations back it. Re-analysis replaces open findings; your decisions stay.

## 2026-11-24

- **UI.** shadcn on Base UI: collapsible sidebar, claude.ai-style timeline with lazy tool details and subagent threads, ⌘K search grouped by conversation that jumps to the exact message, conversation table with an Analysed column.
- **Nightly sync.** launchd job at 02:00 running the installed copy of the ingest scripts (TCC blocks launchd from `~/Desktop`), last-run status and a Sync button in the UI.
- **Postgres model.** Re-runnable ingest with no duplicates: natural keys per line, tool call and API message; enums extended on the fly; forked sessions detected by file birth time and copied history flagged `is_inherited`. Metabase connected.
- **Where the data comes from.** Claude Code writes one JSONL per session under `~/.claude/projects`; skill use shows up as a Skill tool call plus a meta message carrying the SKILL.md body, slash commands as `<command-name>` text.

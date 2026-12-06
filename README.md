# Hindsight

Look back on your Claude Code conversations to make your skills better.

Claude Code keeps every session as a JSONL transcript under `~/.claude/projects`. Hindsight loads those into Postgres, shows them the way claude.ai does, and runs a "meta Claude" over them to find:

- what you had to do right after a skill ran that the skill should have done itself
- skills that need changes (corrections, failures, missing steps)
- repetitive work across conversations that should become a new skill

## What's in the app

| View | What it shows |
|------|---------------|
| Conversations | Every conversation with prompts, replies, tool calls, subagents, skills used, cost and whether it has been analysed. Filter, sort, and start an analysis from any row. |
| Conversation page | A claude.ai-style timeline: prompts, replies, tool calls (details load on demand), skill invocations and subagent threads. |
| Search (⌘K) | Results grouped by conversation. ↵ jumps to the exact message, ⌘↵ opens the conversation. Skill invocations rank first. Type `:` (or press ⌘: to open straight into it) for commands: `:dark`, `:light`, `:system`, `:sync`, `:analyse` (on a conversation), `:sidebar`, and jumps like `:dash`, `:convs`, `:insights`, `:apply`, `:runs`, `:history`. Commands match by prefix, so `:d` is enough to pick from. |
| Insights | Proposed skill updates and new skills as a short list. Each opens its own page with a git-style diff of its `SKILL.md` (line numbers, hunks, changed words highlighted, whole-file toggle), the evidence behind it, and Accept, Apply and Undo in one place. Findings per skill with quoted evidence. Accept or dismiss them. |
| Insights › Apply changes | Accepted proposals become real `SKILL.md` edits: Rebuild merges the change into the current file with one Claude call, you review the diff, Apply writes it, Undo restores the previous file. |
| Analysis runs | Every analysis call with tokens, cost and duration, a cost estimate for what's left, and your Claude plan usage with a forecast of when the 5-hour and weekly windows run out. |
| Sync history | Past ingest runs, with a Sync now button. While Hindsight is open in a tab it also syncs every 5 minutes (labelled `auto`). |
| Settings (`/settings`, `:settings`) | Stop batch analysis past a share of the 5-hour or weekly usage window, stop before the 5-hour reset by default, analysis model and parallelism, auto-sync interval, nightly sync time. |
| Skills (`/skills`, `:skills`) | Every skill in `~/.claude/skills` as one row: description, a 30-day sparkline, times loaded, last used (links to that conversation) and where it stands in Insights. Click a row to open its proposal (an update to review or apply, else the last applied one), or its findings when there is no proposal. Filter (used, never used, open findings), sort, and spot skills whose SKILL.md has no frontmatter. The Snapshots button opens `/skills/snapshots`: every snapshot of the folder, Take snapshot, and Apply to go back to one. Plugin, project and built-in skills Claude used are listed below. |
| Tools (`/tools`, `:tools`) | Tool usage across your history: Bash grouped into patterns, recurring failures, and a ranked list of repeated work worth turning into a script, skill or MCP tool. |
| Setup (`/setup`, `:setup`) | Checks what Hindsight needs (Node, the Claude Code CLI and its login, transcripts, skills, the database) with the fix for anything missing, and walks through what the app does and what costs money. Start here on a new machine. |
| Demo (`/demo`, `:demo`) | Every feature and edge case from `docs/FEATURES.md` with live examples from your own history, for demos and screenshots. |
| Dashboard | A calendar heatmap of every day you used Claude Code, daily activity with a metric switch (prompts, tool calls, output tokens, cost, lines changed), a weekday × hour punch card, highlights (busiest day, longest streak, peak hour, night and weekend share, cache hit rate), and projects, models, tools and skills. |

Light and dark mode follow the OS until you pick one with the toggle next to the name.

## Requirements

- macOS or Linux, Node 23.6+ (runs the `.ts` scripts natively)
- Nothing else by default: the database is built in (PGlite, Postgres compiled to WebAssembly) and kept in `~/.hindsight/pgdata`. To use your own Postgres 15+ instead, paste its connection string in Settings › Database or set `DATABASE_URL`.
- Claude Code, logged in, for analysis only. The analyser calls `claude -p` on your existing login; no API key needed.

## First run

```bash
npx hindsight-cc   # Node 23.6+; opens http://localhost:3100/setup when it's up
```

It unpacks the prebuilt app into `~/.hindsight/app/<version>` and runs it from there. From a clone instead:

```bash
npm install
npm run build && npm start   # the first start creates the database and syncs ~/.claude/projects (about a minute)
```

Open http://localhost:3100 (or `hindsight.localhost:3100`; browsers resolve `*.localhost` to your machine), then Setup (`/setup`) to check everything is in place. `npm run dev` runs the dev server on the same port.

- **Private by design.** The server listens on 127.0.0.1 only, refuses requests addressed to any other host name, and refuses API calls from other sites. Your transcripts never leave your machine, except the conversations you choose to analyse, which go to Claude through your own `claude` login.
- **Nothing spends usage until you ask.** Syncing is free. Analysis runs only when you start it, and nightly sync is off until you turn it on in Settings.
- **Syncing.** Every 5 minutes while a tab is open, and nightly at the time set in Settings while Hindsight runs. If Hindsight was closed at that time, the nightly sync runs when it next starts.
- **Times** are shown in your time zone, read from timestamps your own commands printed in your conversations (`date`, `git log`); with none, the system zone. Set `TZ` to override.

Behind a TLS-intercepting proxy (Zscaler and the like), export the proxy's CA first: `NODE_EXTRA_CA_CERTS=/path/to/ca.pem`.

## Publishing

```bash
npm version patch --no-git-tag-version   # each publish needs a new version
npm run build && npm run package         # dist/: the standalone build, its node_modules as app/_modules, bin/hindsight.mjs
npm publish dist
```

## Configuration

| Variable | Default | Used for |
|----------|---------|----------|
| `DATABASE_URL` | the built-in database | Your own Postgres; wins over the one saved in Settings. The sync creates the database if it's missing |
| `HINDSIGHT_HOME` | `~/.hindsight` | Built-in database (`pgdata`), its log (`db.log`), `config.json` |
| `HINDSIGHT_DB_PORT` | `54329` | Port the built-in database listens on (127.0.0.1) |
| `PORT` | `3100` | `npm start` |
| `TZ` | read from your conversations | Day buckets and every time shown |
| `SRC` | `~/.claude/projects` | Where `npm run ingest` reads transcripts |
| `ANALYSIS_MODEL` | `claude-opus-5-5` | The analyser |
| `LIMITS_PROBE_MODEL` | same as `ANALYSIS_MODEL` | The one-call plan usage check |
| `CLAUDE_BIN` | `~/.local/bin/claude`, else `claude` on PATH, `/opt/homebrew/bin`, `/usr/local/bin` | Path to the Claude Code CLI |

## Database

The built-in database is PGlite: real Postgres in WebAssembly, so every query is the same as on a server. PGlite is one session in one process, so `scripts/db-server.ts` runs it on 127.0.0.1:54329 in its own process: started by whichever of the app, the sync or the analyser needs it first, and gone after 10 idle minutes. Everything connects to it through the normal Postgres driver. It gives each client the session for a whole query or transaction, so while a sync writes, pages wait for it (2 to 3 s for a routine sync, up to about 40 s for `FULL=1`).

Settings › Database switches to your own Postgres: paste a connection string, Hindsight checks it, creates the tables and syncs into it. It's saved in `~/.hindsight/config.json`. The other database keeps its data, and "Use built-in" switches back.

## Backups

Settings › Backups saves a snapshot of everything (conversations, analysis, proposals, settings) to `~/.hindsight/backups` as gzipped JSON lines, with Download and Restore for each. A backup restores into either the built-in database or your own Postgres, so it's also how you move between them. Restore replaces all data in one transaction and saves the current data as a `before-restore-…` backup first; it refuses while a sync or analysis runs. Both run in the background with a progress bar and Cancel; a cancelled restore changes nothing, and a cancelled backup leaves no file. From the terminal: `npm run backup`, `npm run restore -- <file name>`. To restore a file from another machine, copy it into `~/.hindsight/backups`.

Here a backup is about 470 MB and takes 25 to 45 s; a restore about 20 s more. Restoring needs a superuser role (it turns off foreign-key checks while loading), which the built-in database and a local Postgres have.

## Skill snapshots

Hindsight writes to `~/.claude/skills` when you Apply a proposal, so it keeps versions of that folder in `~/.hindsight/skill-snapshots`: one when Hindsight starts, one before every Apply and Undo, and one whenever you press Take snapshot (Skills › Snapshots, `/skills/snapshots`). Each is a list of files pointing at content-addressed copies, so only changed files take space (about 85 MB the first time here, then almost nothing). Symlinked skills are followed; `.git` and `node_modules` are skipped. That page lists them with when and why each was taken and what changed; Apply puts any of them back, after snapshotting what's there now. If Hindsight itself won't start: `npm run skills -- list`, `npm run skills -- restore <id>`.

## Backtesting a skill change

A skill update's page has a Backtest button, which opens `/insights/proposals/<id>/backtest`. Pick how many conversations to replay; each one contributes its most confident finding. It replays each at the finding, once with the current SKILL.md and once with the proposed one, and Claude judges whether the finding is handled (fixed, not fixed or unclear, and whether the new text made anything worse). The estimate updates as you change the number, before anything runs.

A replay is a copy of the conversation up to the step before the finding's evidence (the step you reacted to when the evidence is your correction), with the skill's text swapped in where it loaded, continued with `claude -p --resume` from the conversation's own folder. No tool ever runs: a hook refuses every call and ends the replay, so a replay is Claude's next reply and the tool calls it asked for. User and project settings, hooks and MCP servers aren't loaded, and the temporary session file is deleted afterwards (and skipped by the sync). Each version is replayed twice by default.

From the terminal: `npm run backtest -- --proposal <id> --dry-run` (cases and estimate), then without `--dry-run`; `--conversations 5`, `--findings 1,2`, `--runs 2`.

Limits: one reply per replay, so a finding that only shows several steps later comes back unclear. Findings whose skill text was compacted away before the evidence, or that happened in a subagent, are skipped.

## Ingest

`npm run ingest` (or Sync now in the app) reads every transcript into staging tables, then `db/ingest.sql` upserts them. Re-running is safe: only changed conversations are rebuilt. `FULL=1 npm run ingest` rebuilds every conversation's derived rows. The schema is `db/schema.sql`, applied on every ingest; it only ever adds.

## Analyser

The UI starts analyses for you. From the command line:

```bash
node scripts/analyze.ts sessions --limit 10          # analyse 10 conversations not yet analysed
node scripts/analyze.ts sessions --session <uuid>    # one conversation (--force to redo)
node scripts/analyze.ts sessions --dry-run --show    # print the prompts and a cost estimate, call nothing
node scripts/analyze.ts synthesize                   # turn findings into skill change and new skill proposals
node scripts/analyze.ts rebuild --proposal <id>      # full SKILL.md with one proposal applied, for its diff
node scripts/analyze.ts rebuild --pending            # build diffs for every open or accepted proposal missing one
node scripts/analyze.ts limits                       # read your plan's usage windows (about $0.01)
```

Each conversation is sent as your prompts, Claude's replies and the failed tool calls, plus the current `SKILL.md` of every skill it used. Successful tool calls are counted, not sent, which keeps prompts about a third smaller. One analysis runs at a time (a lock file in `~/.hindsight`). Re-analysing replaces open findings and keeps the ones you accepted or dismissed. A new skill is proposed only when at least two conversations back it. Synthesis then rebuilds every proposed update into a full `SKILL.md` (one call each, about $0.05 to $0.25), so each proposal's diff is ready the moment you open it.

Applying is guarded: only accepted proposals, only skills in `~/.claude/skills` (symlinked skills are written in their target repo), never over a `SKILL.md` that changed since the rebuild, and a new skill never overwrites an existing one. The previous file is kept in Postgres for Undo.

Analysis spends your Claude plan's usage. The Analysis runs page shows the estimate before you start a large batch.

## Stack

Next.js 16 (App Router, Cache Components, standalone output), shadcn/ui on Base UI, Tailwind 4, `pg`. `npm run check` runs the type check, lint and the script checks.

## License

MIT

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
| Settings (`/settings`, `:settings`) | Stop batch analysis past a share of the 5-hour or weekly usage window, stop before the 5-hour reset by default, analysis model and parallelism, auto-sync interval, nightly sync time (applied to launchd). |
| Tools (`/tools`, `:tools`) | Tool usage across your history: Bash grouped into patterns, recurring failures, and a ranked list of repeated work worth turning into a script, skill or MCP tool. |
| Demo (`/demo`, `:demo`) | Every feature and edge case from `docs/FEATURES.md` with live examples from your own history, for demos and screenshots. |
| Dashboard | A calendar heatmap of every day you used Claude Code, daily activity with a metric switch (prompts, tool calls, output tokens, cost, lines changed), a weekday × hour punch card, highlights (busiest day, longest streak, peak hour, night and weekend share, cache hit rate), and projects, models, tools and skills. |

Light and dark mode follow the OS until you pick one with the toggle next to the name.

## Requirements

- Node 23.6+ (runs the `.ts` analyser natively)
- Postgres 15+ with the `claude_history` database and `claude` schema
- Claude Code, logged in. The analyser calls `claude -p` on your existing login; no API key needed.

The schema (`schema.sql`) and the ingest scripts (`ingest.sh`, `ingest.sql`, `install-nightly.sh`) live in a sibling `db/` folder that is not in this repo yet. The Sync now button runs the installed copy at `~/.local/share/claude-history/ingest.sh`, falling back to `../db/ingest.sh`.

## Run it

```bash
npm install
npm run dev -- -p 3100
```

Open http://hindsight.localhost:3100. Chrome, Firefox and Edge resolve `*.localhost` to your machine without a hosts entry.

Behind a TLS-intercepting proxy (Zscaler and the like), export the proxy's CA first: `NODE_EXTRA_CA_CERTS=/path/to/ca.pem`.

## Configuration

| Variable | Default | Used for |
|----------|---------|----------|
| `DATABASE_URL` | `postgres://postgres:postgres@127.0.0.1:5432/claude_history` | Everything |
| `ANALYSIS_MODEL` | `claude-opus-5-5` | The analyser |
| `LIMITS_PROBE_MODEL` | same as `ANALYSIS_MODEL` | The one-call plan usage check |
| `CLAUDE_BIN` | `~/.local/bin/claude` | Path to the Claude Code CLI |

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

Each conversation is sent as your prompts, Claude's replies and the failed tool calls, plus the current `SKILL.md` of every skill it used. Successful tool calls are counted, not sent, which keeps prompts about a third smaller. One analysis runs at a time (Postgres advisory lock). Re-analysing replaces open findings and keeps the ones you accepted or dismissed. A new skill is proposed only when at least two conversations back it. Synthesis then rebuilds every proposed update into a full `SKILL.md` (one call each, about $0.05 to $0.25), so each proposal's diff is ready the moment you open it.

Applying is guarded: only accepted proposals, only skills in `~/.claude/skills` (symlinked skills are written in their target repo), never over a `SKILL.md` that changed since the rebuild, and a new skill never overwrites an existing one. The previous file is kept in Postgres for Undo.

Analysis spends your Claude plan's usage. The Analysis runs page shows the estimate before you start a large batch.

## Stack

Next.js 16 (App Router, Cache Components), shadcn/ui on Base UI, Tailwind 4, `pg`.

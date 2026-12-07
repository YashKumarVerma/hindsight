# Hindsight

Find out what your Claude Code skills keep getting wrong, and fix them.

Claude Code keeps every conversation on your machine. Hindsight reads them and shows you:

- **What you had to do after a skill ran** that the skill should have done itself, with the message that proves it.
- **A fix for each skill**, as a diff of its `SKILL.md` you can accept, test against your past conversations, apply and undo.
- **Work you repeat** across conversations that deserves its own skill or script.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/proposal-dark.png">
  <img alt="A proposed fix to a skill, with the conversations behind it" src="docs/screenshots/proposal.png">
</picture>

<sub>Screenshots use made-up data.</sub>

## Install

```bash
npx hindsight-cc
```

It opens http://localhost:3100/setup, which checks that everything is in place and walks you through the app. The first sync takes about a minute.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/setup-dark.png">
  <img alt="Setup: checks with fixes, then a walkthrough" src="docs/screenshots/setup.png">
</picture>

You need:

- **macOS or Linux** with **Node 23.6 or newer**.
- **Claude Code**, logged in. It's only needed for analysis, which runs on your existing plan; there's no API key to set up.

Nothing else: the database is built in. It takes a few GB for a long history.

## Private, and nothing spends usage until you ask

- Hindsight runs only on your machine (127.0.0.1) and refuses requests from anywhere else.
- Browsing, search and syncing are free and never leave your machine.
- **Analyse** and **Backtest** send conversations to Claude through your own `claude` login and use your plan. Each shows an estimate first: about $0.004 per 1,000 characters of transcript, so roughly $0.10 for a short conversation and $1 for a long one. Settings can stop a batch before it uses up your 5-hour or weekly limit.

## What's in it

### A fix for every skill, with the evidence

Hindsight analyses your conversations, collects findings per skill, and turns them into a proposed `SKILL.md` change. Each proposal shows the diff, why, and links to the exact messages behind it. Accept, then Apply writes the file; Undo puts the old one back.

### Backtest a fix before you apply it

Replays your past conversations at the moment the skill fell short, once with the current `SKILL.md` and once with the proposed one, and Claude judges whether the problem is fixed. Tools never run during a replay.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/backtest-dark.png">
  <img alt="Backtest results: fixed, not fixed or unclear, with both replies side by side" src="docs/screenshots/backtest.png">
</picture>

### Every conversation, readable

Prompts, replies, tool calls, subagents and the skills Claude loaded, with Hindsight's analysis on top.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/conversation-dark.png">
  <img alt="A conversation with its analysis" src="docs/screenshots/conversation.png">
</picture>

### Search everything

<kbd>⌘K</kbd> searches every conversation, grouped by conversation, and jumps to the exact message. Type `:` for commands (`:dark`, `:sync`, `:insights`…).

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/search-dark.png">
  <img alt="Search results grouped by conversation" src="docs/screenshots/search.png">
</picture>

### Your skills at a glance

Every skill in `~/.claude/skills`: how often it's used, when it was last used, open findings and pending fixes. Skills that are never used, or whose `SKILL.md` has no frontmatter (so Claude can't tell when to use it), stand out. Hindsight snapshots the folder before every change, and any snapshot can be restored.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/skills-dark.png">
  <img alt="Skills with usage, findings and fixes" src="docs/screenshots/skills.png">
</picture>

### Find what to automate

Every Bash command Claude ran, grouped into patterns and ranked by how many conversations repeat them and how often they fail. Pick one and Claude designs a script or skill for it.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/tools-dark.png">
  <img alt="Repeated commands ranked as tool candidates" src="docs/screenshots/tools.png">
</picture>

### Your year with Claude Code

A heatmap of every day you used it, activity over time, when you work, and your projects, models, tools and skills.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/dashboard-dark.png">
  <img alt="Dashboard with heatmap and activity" src="docs/screenshots/dashboard.png">
</picture>

### Know what analysis costs

Your plan's 5-hour and weekly usage with a forecast, every analysis call with its tokens and cost, and what's left to analyse.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/analysis-dark.png">
  <img alt="Plan usage and analysis costs" src="docs/screenshots/analysis.png">
</picture>

## Your data

- Everything lives in `~/.hindsight`: the database, backups and skill snapshots.
- **Backups:** Settings › Backups saves everything to `~/.hindsight/backups`, with Download and Restore.
- **Your own Postgres:** paste a connection string in Settings › Database, or set `DATABASE_URL`. Hindsight creates the tables and syncs into it.
- **Syncing:** on start, every 5 minutes while a tab is open, and nightly if you turn it on in Settings.
- **Uninstall:** stop it and delete `~/.hindsight`.

## Configuration

| Variable | Default | Used for |
|----------|---------|----------|
| `PORT` | `3100` | The app |
| `DATABASE_URL` | the built-in database | Your own Postgres; wins over the one saved in Settings |
| `HINDSIGHT_HOME` | `~/.hindsight` | Database, backups, snapshots, `config.json` |
| `HINDSIGHT_DB_PORT` | `54329` | Port of the built-in database (127.0.0.1) |
| `TZ` | read from your conversations | Day buckets and every time shown |
| `SRC` | `~/.claude/projects` | Where transcripts are read from |
| `ANALYSIS_MODEL` | `claude-opus-5-5` | The analyser; Settings can change it too |
| `CLAUDE_BIN` | `~/.local/bin/claude`, else `claude` on PATH, `/opt/homebrew/bin`, `/usr/local/bin` | Path to the Claude Code CLI |
| `HINDSIGHT_NO_OPEN` | unset | Set it to stop `npx hindsight-cc` opening the browser |

Behind a TLS-intercepting proxy (Zscaler and the like), export its CA first: `NODE_EXTRA_CA_CERTS=/path/to/ca.pem`.

## Development

Running from source, how the database, sync, analyser and backtests work, and publishing: [docs/DEVELOPMENT.md](docs/DEVELOPMENT.md).

## License

MIT

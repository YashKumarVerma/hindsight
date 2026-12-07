# Developing Hindsight

How it works inside, and how to run it from source. For using it, see the [README](../README.md).

## From source

```bash
npm install
npm run build && npm start   # the first start creates the database and syncs ~/.claude/projects (about a minute)
```

`npm run dev` runs the dev server on the same port (3100). `npm run check` runs the type check, lint and the script checks. Behind a TLS-intercepting proxy (Zscaler and the like), export the proxy's CA first: `NODE_EXTRA_CA_CERTS=/path/to/ca.pem`.

## Publishing

```bash
npm version patch --no-git-tag-version   # each publish needs a new version
npm run build && npm run package         # dist/: the standalone build, its node_modules as app/_modules, bin/hindsight.mjs
npm publish dist
```

The CLI (`bin/hindsight.mjs`) unpacks the app into `~/.hindsight/app/<version>` on first run and starts it there: Node won't run the `.ts` scripts from inside the npx cache.

## Screenshots

The README's screenshots come from made-up data, never a real history:

```bash
node scripts/demo-data.ts files /Users/Shared/alex     # fake transcripts and skills
HOME=/Users/Shared/alex HINDSIGHT_HOME=/Users/Shared/alex/.hindsight HINDSIGHT_DB_PORT=54500 PORT=3300 npm start
HOME=/Users/Shared/alex HINDSIGHT_HOME=/Users/Shared/alex/.hindsight HINDSIGHT_DB_PORT=54500 node scripts/demo-data.ts seed
```

`seed` refuses to run unless HOME is a folder `files` made. Add a stand-in `claude` in `/Users/Shared/alex/.local/bin` so Setup doesn't show your own path.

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

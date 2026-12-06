# Features and edge cases

What Hindsight does, the edge cases it handles, and where to see each one. Use it for release notes, demos and screenshots. Keep it current: every change that adds a feature or handles a new edge case adds a row here (see the `ship` skill).

- **Shot** says which page and state to screenshot. Pick a real example with the filter or query given, not a hard-coded id: ids are only meaningful in your local database.
- **Since** is the devlog date the item landed.
- **[demo]** links open `/demo` in your local Hindsight (also `:demo` in ⌘K): the same item with live examples from your database, e.g. exactly which conversations were Blocked. Examples come from `lib/demo.ts`; add an entry there with each new row.
- Edge cases list the trigger, what Hindsight does about it, and how to reproduce or find one.

## Pitch in one line

Your Claude Code history in Postgres, browsable and searchable, plus a "meta Claude" that reads your conversations and proposes git-style diffs to your skills, which you review and apply in one click.

---

## 1. Ingest: Claude Code history into Postgres

| Feature | What it does | Shot | Since |
|---|---|---|---|
| Full-history ingest | Reads every `~/.claude/projects/**/*.jsonl` into a normalised schema: sessions, messages, tool calls, skill invocations, API responses, transcripts, PR links | Metabase or `psql` table list | 2026-11-24 |
| Skill and slash-command detection | Skill tool calls plus the injected SKILL.md body, and `<command-name>` slash commands, become `skill_invocations` | Conversation list, Skills column | 2026-11-24 |
| Nightly sync | Runs from inside Hindsight at the time set in Settings (off by default); if Hindsight was closed then, it runs on next start | Sync history page, `cron` runs | 2026-11-24, in-app 2026-11-29 |
| Built-in database | Works with nothing installed: PGlite (Postgres in WebAssembly) in `~/.hindsight/pgdata`, started on demand in its own process. The first start creates the tables and syncs | `/settings` Database card, "Built-in" | 2026-12-01 |
| Your own Postgres | Paste a connection string in Settings; it's checked before saving (a bad password is refused with the reason), the tables are created and a sync fills it. "Use built-in" switches back; neither loses data | `/settings` Database card after connecting, password shown as `****` · [demo](http://hindsight.localhost:3100/demo#database) | 2026-12-01 |
| Fast routine sync | Transcripts with the same size and modified time as last sync aren't read again: 3 s instead of 14 to 20 s | `/runs`, lines column small for auto runs · [demo](http://hindsight.localhost:3100/demo#fast-sync) | 2026-12-01 |
| Backup and restore | Settings › Backups: one click saves everything to `~/.hindsight/backups`; Download or Restore any backup. Works across the built-in database and Postgres both ways; a restore backs up the current data first and is all or nothing. Progress bar (step, %, MB written, elapsed) and Cancel for both; reloading the page picks a running job back up | `/settings` Backups card with a few backups listed · [demo](http://hindsight.localhost:3100/demo#backups) | 2026-12-01 |
| Runs anywhere | One `npm run ingest` creates the database and schema and loads your history; `npm run build && npm start` serves a self-contained build on 127.0.0.1:3100. No launchd, `psql` or bash needed | README first run | 2026-11-29 |
| Your time zone, from your conversations | Day buckets and every time shown use the zone your own commands printed (`date`, `git log`), so it's right even when the server runs in UTC; dates and numbers follow your system locale | Dashboard footer "in India Standard Time" | 2026-11-29 |
| Near-realtime sync | While a tab is visible, syncs every 5 minutes | Sidebar footer "Synced 2 min ago · auto" · [demo](http://hindsight.localhost:3100/demo#auto-sync) | 2026-11-26 |
| Install with npx | `npx hindsight-cc`: a prebuilt 14 MB package, no clone or build; unpacks to `~/.hindsight/app/<version>`, starts on 127.0.0.1:3100 and opens Setup | Terminal running `npx hindsight-cc` | 2026-12-06 |
| Setup and walkthrough | `/setup` (`:setup`, sidebar): checks Node, the Claude Code CLI and its login (`claude auth status`, free), transcripts, skills and the database, each with the fix; then a 7-step tour of what Hindsight does and what costs money. The Dashboard links there when nothing is synced or Claude Code is missing | `/setup` · [demo](http://hindsight.localhost:3100/demo#setup) | 2026-12-06 |
| Sync history | Every run with trigger (manual, cron, ui, auto), duration and new events | `/runs` · [demo](http://hindsight.localhost:3100/demo#sync-history) | 2026-11-24 |

| Edge case | Handling | How to see it |
|---|---|---|
| Claude Code installed with Homebrew or npm | Found on PATH, then `/opt/homebrew/bin` and `/usr/local/bin`; `CLAUDE_BIN` still wins. Set to something that isn't a program, Setup says so | Setup, Claude Code CLI row |
| Re-running ingest | Natural keys per line, tool call and API message: no duplicates, safe to re-run any time | Click Sync now twice; second run shows ~0 new events · [demo](http://hindsight.localhost:3100/demo#rerun-no-dupes) |
| Forked or resumed sessions copy earlier history | Fork detected by file birth time; copied lines flagged `is_inherited` and left out of counts and analysis | Conversations with the fork icon in the list · [demo](http://hindsight.localhost:3100/demo#forked) |
| New enum values in future Claude Code versions | Enums extended on the fly (`claude.sync_enum`) instead of failing | `\dT+ claude.*` |
| Sync killed mid-way (crash, out of memory) | The ingest lock is a file holding its pid; a dead holder's lock is taken over; the next run marks the stranded run failed, and a run stuck "running" stops blocking Sync after an hour | Kill an ingest, click Sync now |
| Requests from another site or host name | Server binds 127.0.0.1; requests for any other Host (DNS rebinding) and cross-site API posts get 403 | `curl -H 'Host: x.example' localhost:3100` |
| Fresh install defaults | Nightly sync off; nothing spends plan usage until you start an analysis | New database, `/settings` |
| Several tabs open | Server only starts an auto sync if the last one began over 5 minutes ago, so N tabs mean one sync | Open two tabs, check `/runs` |
| Backup or restore cancelled | Backup: the partial file is deleted. Restore: rolled back, data unchanged (the `before-restore-…` backup stays). Shown in grey, not as an error | Settings › Backups, Back up, then Cancel |
| Sync clicked while one is running | Refused, shown as running | Click Sync now during a sync |

## 2. Browse and search

| Feature | What it does | Shot | Since |
|---|---|---|---|
| Dashboard | Stat tiles, calendar heatmap, daily bars with metric switch, weekday × hour punch card, highlights (busiest day, streak, peak hour, night and weekend share), projects, models, tools, skills | `/`, both themes · [demo](http://hindsight.localhost:3100/demo#dashboard) | 2026-11-26 |
| Conversation list | Sortable, filterable table: project, date range, analysed status, search; skills, tokens, cost, Analyse button | `/conversations` · [demo](http://hindsight.localhost:3100/demo#conversation-list) | 2026-11-24 |
| Conversation view | claude.ai-style timeline, lazy tool details, subagent threads, PR links, fork link | `/s/<id>` of a conversation with subagents · [demo](http://hindsight.localhost:3100/demo#subagents) | 2026-11-24 |
| ⌘K search | Grouped by conversation, jumps to the exact message (`?focus=`), ⌘↵ opens the conversation | ⌘K, type a skill name · [demo](http://hindsight.localhost:3100/demo#jump-to-message) | 2026-11-24 |
| Animated placeholder | Types sample queries and commands when the palette opens | ⌘K, empty | 2026-11-26 |
| `:` commands | `:dark`, `:light`, `:system`, `:sync`, `:analyse`, `:sidebar`, page jumps; ⌘: opens straight into commands | ⌘:, list of commands | 2026-11-26 |
| Light and dark mode | Follows the OS until you pick; set before paint, no flash | Any page, toggle in sidebar | 2026-11-26 |
| Fast view switching | Visited pages kept in the browser for 5 minutes; Dashboard aggregates cached for a minute | Screen recording switching tabs | 2026-11-26 |

| Edge case | Handling | How to see it |
|---|---|---|
| Untitled conversations | Fall back to the first prompt, truncated | Dashboard "Biggest conversation" · [demo](http://hindsight.localhost:3100/demo#untitled) |
| Long tail of models | Models under 1% folded into "N others" | Dashboard Models card |
| Chart axis for odd peaks | "Nice" y-axis steps, not 200 for a peak of 118 | Dashboard daily chart |
| Stale data after a sync or action | `router.refresh()` clears the page cache | Sync, then go back to a visited page |
| Reduced motion | Placeholder animation and progress stripes stop | macOS Reduce motion on |
| `:` left in the palette after closing | Cleared on close | ⌘:, Esc, ⌘K |
| `:analyse` outside a conversation | Hidden; only offered on `/s/<id>` | ⌘: on the Dashboard |
| Phone width | Every page checked at 400px for sideways scroll | `node scripts/ui-check.mjs` |

## 3. Tools: usage, failures, what to automate

| Feature | What it does | Shot | Since |
|---|---|---|---|
| Tools page | Every tool call across your history: totals, failure rate, Bash share, how much Bash duplicates built-in tools | `/tools` top tiles · [demo](http://hindsight.localhost:3100/demo#tools) | 2026-11-26 |
| Bash patterns | 10k Bash commands reduced to ~600 patterns (`git push`, `glab api`, `curl gitlab…/api`), sortable by calls, conversations, failures; examples open the exact message | `/tools#patterns`, one row expanded | 2026-11-26 |
| Build-a-tool candidates | Ranked table of patterns by how many conversations repeat them, weighted up when they fail; git and shell plumbing left out. Each row has **Design tool**, or **View N designs** once proposals exist | `/tools#candidates` | 2026-11-26 |
| Recurring failures | Tool errors grouped by shape, with examples | `/tools#failures` · [demo](http://hindsight.localhost:3100/demo#tool-failures) | 2026-11-26 |
| Per-tool table | Calls, failures, conversations, 30-day sparkline, MCP server | `/tools#tools` | 2026-11-26 |
| Pattern page | Every call in one pattern (newest 200, failures always included): All/Failed switch, a timeline of ticks (failures red), calls grouped by conversation and closed by default, each command expanding to full text, error and a link to the message | `/tools/pattern?p=…` · [demo](http://hindsight.localhost:3100/demo#tool-pattern) | 2026-11-26 |
| Design a tool | Claude reads up to 40 calls (all failures first, max 4 per conversation) plus your skill list and returns a script, skill, or skill with a script: interface and params, which calls it replaces, how it handles each failure seen, what it leaves out, and draft files with copy buttons. Live progress while it runs | Pattern page with a proposal · [demo](http://hindsight.localhost:3100/demo#tool-design) | 2026-11-26 |
| Design several tools | Tick candidates and design them one after another, one run each; rows show "Designing…" until done | `/tools` with rows ticked | 2026-11-26 |

| Edge case | Handling | How to see it |
|---|---|---|
| Setup and filters around the real command (`cd x && … \| head`) | Dropped; the main step names the pattern | `scripts/check-tool-signature.ts` |
| Heredoc bodies and `\` line breaks | Treated as part of one command, not new commands | Same |
| `id=$(glab api …)`, `until out=$(…)` | Inner command used | Same |
| `$P sql …` after `P=/path/run.sh` | Named after the script | a `<script>.sh` row in Bash patterns |
| Quoted paths with spaces (`"…/Google Chrome"`) | Kept as one word | `Google Chrome` row |
| Flag values (`kubectl -n prod get`) | Not mistaken for subcommands | `kubectl get …` rows |
| Errors with paths, ids, numbers | Masked so the same failure groups together; harness refusals (you rejected, auto-mode classifier, settings) named as such | `/tools#failures` |
| Bash doing built-in work (grep, cat, ls, sed) | Tagged "use Grep/Read/Glob" and kept out of candidates | Badges in Bash patterns |
| Page weight with hundreds of rows | Examples render only when a row is opened | — |
| Cost shown before designing | Estimate from the same sample the analyser sends | Pattern page button text |
| Pattern text is free input | Passed to the analyser as an argument array, never through a shell | — |
| Designing while a batch analysis runs | Allowed: own table, no lock, doesn't block or get blocked by conversation runs | Start one during Analyse all |
| Reload during a design run | Run row records the pattern, so the page picks the live progress back up | Reload mid-run |
| An existing skill already fits | Proposal says "extends <skill>" and writes the files as an addition | First glab api design extends a PR-workflow skill |
| Secrets in the sampled commands | Prompt forbids copying tokens; credentials read from the env var names the calls use | Draft files |

## 4. Analysis ("meta Claude")

| Feature | What it does | Shot | Since |
|---|---|---|---|
| Per-conversation analysis | Finds manual follow-ups after a skill ran, corrections, failures, and repeatable workflows; every finding cites and quotes a message | Conversation page "Hindsight analysis" box · [demo](http://hindsight.localhost:3100/demo#analysis-box) | 2026-11-25 |
| Synthesis | Merges findings into skill updates; proposes a new skill only when two or more conversations back it | `/insights` Updates and New skills tabs · [demo](http://hindsight.localhost:3100/demo#synthesis-run) | 2026-11-25 |
| Analyse from the list | One click per conversation, opens a live run page | Analyse button in `/conversations` · [demo](http://hindsight.localhost:3100/demo#single-run) | 2026-11-25 |
| Analyse several at once | Pick conversations (or select all filtered) and run them as one batch, with a cost estimate in the selection bar | `/conversations` with rows ticked | 2026-11-26 |
| Live run page | N of M, segmented progress bar, ETA and rate, totals, "Working on now" with streamed thinking and answer characters, sortable and filterable call table, rows flash on change | `/analysis/runs/<id>` while a batch runs · [demo](http://hindsight.localhost:3100/demo#batch-run) | 2026-11-26 |
| Cost and usage log | Tokens, cost, duration, prompt size per call; daily spend; estimate for what's left | `/analysis` · [demo](http://hindsight.localhost:3100/demo#costs) | 2026-11-25 |
| Plan usage | Five-hour and weekly utilisation read from every call, with a forecast of when a window runs out | `/analysis` limits card · [demo](http://hindsight.localhost:3100/demo#costs) | 2026-11-25 |
| Stop now / stop before the limit resets | A running batch or synthesis can be stopped now, or scheduled to stop just before the 5-hour window resets, so analysis uses only what is left of the current window. Insights can start a batch that way | Running run page, top bar · Insights checkbox | 2026-11-26 |
| Settings page | Stop before the 5-hour or weekly window resets, usage limits (5-hour and weekly, as a share, with current usage shown), analysis model and parallelism, auto-sync interval, nightly sync time | `/settings` · [demo](http://hindsight.localhost:3100/demo#settings) | 2026-11-26 |

| Edge case | Handling | How to see it |
|---|---|---|
| Claude's safeguards refuse a conversation (e.g. `cyber`) | Marked **Blocked** and done, skipped by every batch run and pending count; Re-analyse retries once | `/conversations`, Analysed filter → Blocked; open one for the banner · [demo](http://hindsight.localhost:3100/demo#blocked) |
| Conversation still in progress | Only conversations idle for 30 minutes are queued | Pending count excludes today's open chat |
| New messages after analysis | Conversation goes back to pending | Continue an analysed chat, wait 30 min · [demo](http://hindsight.localhost:3100/demo#pending-new-messages) |
| Two analyses at once | Lock file in `~/.hindsight`; the UI refuses with "already running" and links to it | Click Analyse twice |
| Evidence pointing at a message that doesn't exist | Cited message id checked against the conversation; unknown ids dropped, so the finding shows its quote without a broken link. The quote itself is not yet checked against the message text | Findings with a quote but no "jump to message" link · [demo](http://hindsight.localhost:3100/demo#evidence-dropped) |
| Re-analysis | Replaces open findings; your accept or dismiss decisions stay | Re-analyse an analysed conversation |
| Huge transcripts | Successful tool calls counted, not sent (−36% characters); failed ones kept, trimmed | Run page "Sent" column |
| Hung `claude -p` | Killed after 15 minutes, call marked failed | — |
| One conversation fails in a batch | Counted as failed, batch continues | Run 24: 101 done, 4 failed · [demo](http://hindsight.localhost:3100/demo#failed-in-batch) |
| Run marked running forever | Treated as failed after 2 hours | — |
| Calls still running at the stop time | Nothing new starts in the last 2 minutes; `claude -p` children are killed 30 s before; cut conversations stay pending, not failed | Stop a live run: it ends "stopped" within seconds |
| Synthesis chained after a stopped batch | Batch exits 3, so `sessions && synthesize` skips it; a synthesis that does start inherits the batch's deadline | — |
| Window about to reset when starting | Refused if the reset is under 5 minutes away | — |
| Usage limit reached mid-batch | No new conversations; running ones finish; run ends "stopped" with the window and limit in the reason | Set the 5-hour limit below current usage, start a batch |
| Window resets mid-batch | With "stop before reset" on (5-hour, weekly or both), every batch adopts the earliest upcoming reset as its stop time, wherever it was started | Run page shows "Stops at …" |
| Old usage reading | Trusted until its window resets (usage only rises within a window), ignored after | — |
| Invalid settings saved | Each field falls back to its default; concurrency clamps to 1–4 | — |
| Bulk run past a usage limit | Picked conversations stop like any batch; queued tool designs are each re-checked and the rest marked stopped | Lower the 5-hour limit, design two tools |
| Bulk ids from the page | Validated (UUIDs, pattern length) and passed as arguments, never through a shell | — |

## 5. Insights, diffs and Apply

| Feature | What it does | Shot | Since |
|---|---|---|---|
| Git-style diff per proposal | Every update is rebuilt into a full SKILL.md so the diff is instant; word-level highlights, whole-file toggle | `/insights/proposals/<id>` · [demo](http://hindsight.localhost:3100/demo#proposal-update) | 2026-11-26 |
| Proposal review page | Title, summary, full-width diff, evidence sidebar with quotes linked to the exact message, previous/next | Same · [demo](http://hindsight.localhost:3100/demo#proposal-update) | 2026-11-26 |
| Accept → Apply → Undo | Writes `~/.claude/skills/<name>/SKILL.md`; Undo restores the previous file | Apply changes tab · [demo](http://hindsight.localhost:3100/demo#apply) | 2026-11-26 |
| Compact proposal cards | `+N −M` diff stat per card | `/insights` · [demo](http://hindsight.localhost:3100/demo#insights) | 2026-11-26 |
| Back to the conversation | Opening Insights from a conversation (all insights, or a finding's skill badge) shows "← Back to “title”" in the header on Insights and every proposal you open from there | `/s/<id>` → all insights → a proposal, header top right |
| Skills dashboard | `/skills` (sidebar Skills, `:skills`): one row per skill in `~/.claude/skills` with its description, 30-day sparkline, times loaded, last used (links to the conversation) and Insights status (update to review, ready to apply, applied, or open findings). Clicking a row opens that skill's proposal, or Insights › Findings filtered to it (`?skill=`). Filter (used, never used, open findings), sort, search; plugin, project, built-in and removed skills Claude used listed below | `/skills` sorted by Most used, then Never used · [demo](http://hindsight.localhost:3100/demo#skills-dashboard) | 2026-12-01 |
| Skill snapshots | Versions of `~/.claude/skills` (symlinked skills followed): taken when Hindsight starts, before every Apply and Undo, and on demand. Skills › Snapshots (`/skills/snapshots`) lists them; Take snapshot, or Apply any one; what was there is snapshotted first, so a restore can be undone. Unchanged files are stored once. `npm run skills -- list / restore <id>` works when the app won't start | `/skills/snapshots` after Take snapshot and an Apply · [demo](http://hindsight.localhost:3100/demo#skill-snapshots) | 2026-12-01 |
| Backtest a skill update | Proposal page › Backtest (`/insights/proposals/<id>/backtest`, the button shows the last result): choose N conversations (one case each, its most confident finding; the estimate follows N), then it replays the step before each finding with the current and the proposed SKILL.md, tools refused by a hook, and Claude judges each one fixed / not fixed / unclear, plus regressions. Stop while running; Show the replies puts the real conversation, current and proposed side by side. `npm run backtest -- --proposal <id>` | `/insights/proposals/<id>/backtest` with a finished run, one case expanded · [demo](http://hindsight.localhost:3100/demo#backtest) | 2026-12-02 |

| Edge case | Handling | How to see it |
|---|---|---|
| Skill edited after the diff was built | Apply refuses (sha256 mismatch); Rebuild diff offered | Edit a SKILL.md, then Apply |
| Diff stays exact over time | Base text stored (`rebuilt_base_md`) | Old proposal still shows its original diff |
| New skill name already exists | Never overwrites | — |
| Skill name tries to leave the skills folder | Name regex plus realpath check | — |
| Undo after you edited the applied file | Refused, so your edits aren't lost | Apply, edit, Undo · [demo](http://hindsight.localhost:3100/demo#applied) |
| SKILL.md without frontmatter at the top | Card says so in red: Claude Code can't read its description, so it never knows when to use it | `/skills`, a skill whose SKILL.md starts with a heading |
| Symlinked skills and loose `.md` files | Symlinks followed (link icon shows the target); folders without SKILL.md and loose files aren't skills, so they're left out | `/skills`, hover the link icon |
| Skills changed outside Hindsight, then something breaks | Restore an older snapshot; new skill folders since then are removed, symlinked skills are written through to their repos, file modes kept. A snapshot with nothing changed isn't duplicated | Skills › Snapshots, Apply |
| Backtest replay asks for a tool | A PreToolUse hook refuses it and ends the replay (checked: a Bash `touch` is blocked even with permissions bypassed); user hooks, settings and MCP servers aren't loaded | Any backtest case, Show the replies: replies end at their first tool call |
| Backtest evidence is your correction or an interruption | The replay starts at the step you reacted to, never at "[Request interrupted by user]" | A case whose finding quotes you |
| Backtest replay session file | Written next to the conversation only while it runs, deleted after, skipped by the sync; a killed backtest's files are removed on the next run | `~/.hindsight/backtest-forks` is empty after a run |
| Backtest verdict fails after the replays ran | Judge retried once; if it still fails the replays are kept and Judge again re-judges them without replaying (`--rejudge`) | Backtest page, a case marked Failed |
| App rebuilt while a backtest runs | Backtests start from your home folder, so deleting `.next/standalone` doesn't break them | Rebuild during a run |
| Finding that can't be replayed | Skipped with the reason: skill text compacted away, loaded in a subagent, no record of the skill load, | Backtest page, "N findings can't be replayed" |
| Rebuild drops the frontmatter or half the file | Rejected | — |
| Symlinked skill | Written at the real path in its target repo | Apply a symlinked skill |
| DB write fails after the file was written | File restored | — |
| Rebuild summary in first person | Prompt asks for a description of the change | New proposals' summaries |

---

## Release-note material

Lines that sell, with the shot that backs each:

- "See what Claude learned about how you work": Insights with a git-style diff to one of your skills.
- "One click from finding to fix": Accept → Apply → Undo on a proposal page.
- "Every claim cites the message": evidence sidebar quote linking into the conversation.
- "Watch it think": run page with "Working on now" and the streamed character count.
- "Your year with Claude Code": Dashboard heatmap and punch card.
- "Doesn't waste your plan": Blocked conversations skipped, idle-only queue, cost log.
- "⌘K for everything": palette with `:` commands.
- "Find what to automate": Tools page candidates, e.g. `glab api` repeated in 23 conversations.
- "From 231 hand-written commands to one tool": pattern page with its designed tool and the 11 failures it handles.

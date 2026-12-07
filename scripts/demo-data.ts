// Made-up Claude Code history for the README screenshots, so they never show anyone's real work.
//   node scripts/demo-data.ts files <home>   writes <home>/.claude/projects and <home>/.claude/skills
//   node scripts/demo-data.ts seed           adds analysis results (findings, proposals, a backtest) to the database
// Run the app with HOME=<home> HINDSIGHT_HOME=<home>/.hindsight so it reads only this.
import { createHash, randomUUID } from "node:crypto"
import { existsSync, mkdirSync, writeFileSync } from "node:fs"
import path from "node:path"
import pg from "pg"
import { databaseUrl } from "../lib/local-db.ts"

let seed = 7
const rand = () => ((seed = (seed * 1664525 + 1013904223) % 2 ** 32) / 2 ** 32)
const pick = <T,>(a: T[]) => a[Math.floor(rand() * a.length)]
const int = (lo: number, hi: number) => Math.round(lo + Math.floor(rand() * (hi - lo + 1)))
const USER = "/Users/alex"
const DAY = 86_400_000
const MARKER = ".hindsight-demo-home"

const SKILLS: Record<string, string> = {
  "deploy-preview": `---
name: deploy-preview
description: Deploy the current branch to a preview environment and post the URL on the PR.
---

# Deploy preview

1. Check the branch is pushed: \`git status -sb\`.
2. Build the image: \`make image TAG=$(git rev-parse --short HEAD)\`.
3. Deploy: \`kubectl -n previews apply -k deploy/preview\`.
4. Wait for the rollout: \`kubectl -n previews rollout status deploy/web-$BRANCH\`.
5. Comment the preview URL on the PR with \`gh pr comment\`.
`,
  "write-migration": `---
name: write-migration
description: Write a reversible SQL migration for billing-api and test it against a local database.
---

# Write a migration

- Create \`migrations/<timestamp>_<name>.up.sql\` and the matching \`.down.sql\`.
- Run \`make migrate-up\` then \`make migrate-down\` against the local database.
- Never edit a migration that has been merged.
`,
  "release-notes": `---
name: release-notes
description: Draft release notes from the merged PRs since the last tag.
---

# Release notes

1. \`git describe --tags --abbrev=0\` for the last tag.
2. \`gh pr list --state merged --search "merged:>DATE"\`.
3. Group by Features, Fixes, Internal. One line per PR, linked.
`,
  "pr-review": `---
name: pr-review
description: Review a pull request for correctness, tests and naming, and leave comments.
---

# PR review

1. \`gh pr diff <n>\` and read every changed file.
2. Run the tests that cover the change.
3. Leave inline comments with \`gh pr review --comment\`.
`,
  "incident-summary": `---
name: incident-summary
description: Summarise an incident from the alert, the logs and the Slack thread into a short write-up.
---

# Incident summary

Timeline, impact, root cause, follow-ups. Keep it under a page.
`,
  "db-backfill": `---
name: db-backfill
description: Run a batched backfill on billing-api with progress and a dry run first.
---

# Backfill

Always dry run first. Batches of 1,000, sleep 200 ms between batches.
`,
  changelog: `---
name: changelog
description: Update CHANGELOG.md from the commits on this branch.
---

# Changelog

Add one line per user-facing change under Unreleased.
`,
  "api-client": `# API client generator

Regenerate the TypeScript client from openapi.yaml with \`npm run gen:client\`.
`,
}

const PROJECTS = [
  { dir: "acme-web", weight: 5, branch: ["main", "feat/checkout-v2", "fix/cart-totals", "feat/search"], titles: ["Fix cart totals rounding on discounts", "Add search suggestions to the header", "Checkout v2: address form validation", "Flaky Playwright test on login", "Migrate pages to the app router", "Dark mode for the account page", "Speed up product list rendering"], skills: ["deploy-preview", "pr-review", "release-notes"], bash: ["npm test", "npm run lint", "npx playwright test", "git status", "git diff", "gh pr create --fill", "gh pr view", "npm run build", "git log --oneline -10"] },
  { dir: "billing-api", weight: 4, branch: ["main", "feat/invoices-pdf", "fix/proration"], titles: ["Proration is off by one day", "Add PDF invoices", "Backfill tax ids for EU customers", "Index for slow invoice query", "Retry webhook deliveries", "Add refunds endpoint"], skills: ["write-migration", "db-backfill", "pr-review"], bash: ["go test ./...", "go vet ./...", "make migrate-up", "psql -c 'explain analyze select …'", "git status", "gh pr create --fill", "docker compose up -d"] },
  { dir: "infra", weight: 2, branch: ["main", "chore/node-pool"], titles: ["Resize the preview node pool", "Alert on 5xx rate", "Terraform plan for the new bucket", "Rotate the CI deploy key"], skills: ["incident-summary"], bash: ["terraform plan", "terraform fmt", "kubectl get pods -A", "kubectl logs deploy/web", "gcloud container clusters list"] },
  { dir: "mobile-app", weight: 2, branch: ["main", "feat/push"], titles: ["Push notification permissions on Android", "Crash on cold start (iOS 19)", "Offline cart sync"], skills: ["pr-review", "release-notes"], bash: ["npx expo start", "npm test", "git status", "xcrun simctl list"] },
  { dir: "notes", weight: 1, branch: ["main"], titles: ["Plan for Q1 billing work", "Write up the outage from Tuesday"], skills: ["incident-summary"], bash: ["ls", "git status"] },
]

// Conversations where a skill fell short, so the analysis results below have real messages to point at.
const STORIES = [
  { project: "acme-web", skill: "deploy-preview", title: "Preview for checkout v2", after: "the preview is up but the checkout page 500s, you didn't run the migrations against the preview database first", follow: "kubectl -n previews exec deploy/web-checkout -- npm run migrate" },
  { project: "acme-web", skill: "deploy-preview", title: "Preview for the search branch", after: "run the db migrations on the preview before deploying, same as last time", follow: "kubectl -n previews exec deploy/web-search -- npm run migrate" },
  { project: "acme-web", skill: "deploy-preview", title: "Preview for the cart fix", after: "the PR comment has the internal URL, post the public one (https://<branch>.preview.acme.dev)", follow: "gh pr comment 482 --body 'Preview: https://fix-cart.preview.acme.dev'" },
  { project: "mobile-app", skill: "pr-review", title: "Review the push notifications PR", after: "don't approve it, leave it as comments only, I approve after QA", follow: "gh pr review 77 --comment --body 'Comments inline.'" },
  { project: "billing-api", skill: "write-migration", title: "Migration for the refunds table", after: "add the index concurrently, this table has 40M rows", follow: "sed -i '' 's/CREATE INDEX/CREATE INDEX CONCURRENTLY/' migrations/20261118_refunds.up.sql" },
  { project: "billing-api", skill: "write-migration", title: "Migration for invoice pdf urls", after: "CONCURRENTLY again please, and it can't run in a transaction", follow: "echo '-- no-transaction' | cat - migrations/20261124_invoice_pdf.up.sql > /tmp/m && mv /tmp/m migrations/20261124_invoice_pdf.up.sql" },
  { project: "acme-web", skill: "release-notes", title: "Release notes for 4.2", after: "", follow: "" },
]

type Line = Record<string, unknown>

function conversation(home: string, p: (typeof PROJECTS)[number], start: number, title: string, story?: (typeof STORIES)[number]) {
  const session = randomUUID()
  const cwd = `${USER}/code/${p.dir}`
  const branch = pick(p.branch)
  const model = rand() < 0.75 ? "claude-opus-5-5" : "claude-sonnet-5-5"
  const lines: Line[] = []
  let t = start
  let parent: string | null = null
  let cost = 0
  const base = () => ({ sessionId: session, cwd, gitBranch: branch, version: "2.1.330", entrypoint: "cli", isSidechain: false, userType: "external" })
  const push = (l: Line) => { const uuid = randomUUID(); lines.push({ ...base(), ...l, uuid, parentUuid: parent, timestamp: new Date(t).toISOString() }); parent = uuid; t += int(4, 40) * 1000; return uuid }
  const assistant = (content: unknown[], stop = "tool_use") => {
    const out = int(80, 1800), read = int(20_000, 140_000)
    cost += (out * 75 + read * 1.5 + 2000 * 18.75) / 1e6
    push({ type: "assistant", requestId: `req_${randomUUID().slice(0, 12)}`, message: { id: `msg_${randomUUID().slice(0, 16)}`, type: "message", role: "assistant", model, content, stop_reason: stop, usage: { input_tokens: int(3, 40), output_tokens: out, cache_read_input_tokens: read, cache_creation_input_tokens: int(500, 6000) } } })
  }
  const prompt = (text: string) => push({ type: "user", permissionMode: "default", promptSource: "user", message: { role: "user", content: text } })
  const tool = (name: string, input: Record<string, unknown>, result: string, isError = false) => {
    const id = `toolu_${randomUUID().slice(0, 20)}`
    assistant([{ type: "tool_use", id, name, input }])
    push({ type: "user", message: { role: "user", content: [{ type: "tool_result", tool_use_id: id, content: result, is_error: isError }] }, toolUseResult: name === "Bash" ? { stdout: result, stderr: "", interrupted: false } : result, sourceToolAssistantUUID: parent })
    return id
  }
  const skill = (name: string) => {
    const id = tool("Skill", { skill: name }, `Launching skill: ${name}`)
    push({ type: "user", isMeta: true, sourceToolUseID: id, message: { role: "user", content: [{ type: "text", text: `Base directory for this skill: ${USER}/.claude/skills/${name}\n\n${SKILLS[name].replace(/^---[\s\S]*?---\n\n/, "")}` }] } })
  }
  const work = (n: number) => {
    for (let i = 0; i < n; i++) {
      const r = rand()
      if (r < 0.45) { const cmd = pick(p.bash); const fail = rand() < 0.08; tool("Bash", { command: cmd, description: `Run ${cmd.split(" ")[0]}` }, fail ? `${cmd.split(" ")[0]}: exit status 1` : "ok", fail) }
      else if (r < 0.7) tool("Read", { file_path: `${cwd}/src/${pick(["cart", "checkout", "invoice", "api", "search", "auth"])}.${p.dir === "billing-api" ? "go" : "ts"}` }, "(file contents)")
      else if (r < 0.9) tool("Edit", { file_path: `${cwd}/src/${pick(["cart", "checkout", "invoice", "api"])}.${p.dir === "billing-api" ? "go" : "ts"}`, old_string: "total", new_string: "subtotal" }, "The file has been updated.")
      else tool("Grep", { pattern: pick(["TODO", "roundTo", "proration", "useCart"]), path: cwd }, "3 files")
    }
  }

  push({ type: "user", permissionMode: "default", promptSource: "user", message: { role: "user", content: story ? `${story.title.toLowerCase()}` : title.charAt(0).toLowerCase() + title.slice(1) } })
  if (story) {
    skill(story.skill)
    work(int(3, 6))
    assistant([{ type: "text", text: `Done. ${story.skill === "deploy-preview" ? "The preview is deployed and the URL is on the PR." : story.skill === "pr-review" ? "I've reviewed the PR and approved it." : story.skill === "write-migration" ? "The migration is written and runs up and down locally." : "Release notes drafted in RELEASE_NOTES.md."}` }], "end_turn")
    if (story.after) {
      prompt(story.after)
      tool("Bash", { command: story.follow, description: "Fix up" }, "ok")
      assistant([{ type: "text", text: "Fixed. I'll do that first next time." }], "end_turn")
    }
  } else {
    if (rand() < 0.35) skill(pick(p.skills))
    for (let turn = int(2, 9); turn > 0; turn--) {
      work(int(1, 7))
      assistant([{ type: "text", text: pick(["Done, tests pass.", "Here's what I changed and why.", "Found it: the rounding happens before the discount.", "That's in place; want me to open a PR?", "The build is green."]) }], "end_turn")
      if (turn > 1) prompt(pick(["ok, now add a test for it", "looks good, open a PR", "can you also handle the empty case", "run the full suite", "what about the mobile layout?", "ship it", "why is this slower than before?"]))
    }
  }
  lines.push({ type: "ai-title", sessionId: session, aiTitle: story?.title ?? title })
  lines.push({ type: "cost-state", sessionId: session, totalCostUSD: Math.round(cost * 100) / 100, totalLinesAdded: int(5, 400), totalLinesRemoved: int(0, 150) })
  const dir = path.join(home, ".claude/projects", `-Users-alex-code-${p.dir}`)
  mkdirSync(dir, { recursive: true })
  writeFileSync(path.join(dir, `${session}.jsonl`), lines.map((l) => JSON.stringify(l)).join("\n") + "\n")
}

function files(home: string) {
  mkdirSync(home, { recursive: true })
  writeFileSync(path.join(home, MARKER), "")
  for (const [name, md] of Object.entries(SKILLS)) {
    mkdirSync(path.join(home, ".claude/skills", name), { recursive: true })
    writeFileSync(path.join(home, ".claude/skills", name, "SKILL.md"), md)
  }
  const today = new Date(); today.setHours(0, 0, 0, 0)
  const weighted = PROJECTS.flatMap((p) => Array(p.weight).fill(p))
  let n = 0
  for (let d = 110; d >= 0; d--) {
    const day = today.getTime() - d * DAY
    const dow = new Date(day).getDay()
    const busy = (dow === 0 || dow === 6 ? 0.25 : 1) * (d < 40 ? 1.6 : 0.8)
    for (let i = Math.round(rand() * 3 * busy); i > 0; i--) {
      const hour = rand() < 0.1 ? int(21, 23) : int(9, 19)
      const p = pick(weighted)
      conversation(home, p, day + hour * 3_600_000 + int(0, 59) * 60_000, pick(p.titles)); n++
    }
  }
  STORIES.forEach((s, i) => conversation(home, PROJECTS.find((p) => p.dir === s.project)!, today.getTime() - (30 - i * 4) * DAY + 11 * 3_600_000, s.title, s))
  console.log(`${n + STORIES.length} conversations and ${Object.keys(SKILLS).length} skills in ${home}`)
}

async function seedAnalysis() {
  // It empties the analysis tables: only ever against a demo home made by `files`.
  const home = process.env.HOME!
  if (!existsSync(path.join(home, MARKER)) || !process.env.HINDSIGHT_HOME?.startsWith(home)) throw new Error("seed only runs with HOME=<demo home> HINDSIGHT_HOME=<demo home>/.hindsight")
  const db = new pg.Client({ connectionString: await databaseUrl() })
  await db.connect()
  const q = async (sql: string, params: unknown[] = []) => (await db.query(sql, params)).rows
  await q("TRUNCATE claude.backtest_cases, claude.backtests, claude.skill_proposals, claude.skill_findings, claude.session_analyses, claude.analysis_calls, claude.analysis_runs, claude.rate_limit_snapshots RESTART IDENTITY CASCADE")
  const [run] = await q(`INSERT INTO claude.analysis_runs (kind, status, model, started_at, finished_at, sessions_total, sessions_done, cost_usd)
    VALUES ('session', 'success', 'claude-opus-5-5', now() - interval '3 days', now() - interval '3 days' + interval '41 minutes', 96, 96, 0) RETURNING run_id`)
  const sessions = await q(`SELECT s.session_id, s.ended_at, coalesce(s.ai_title, '') AS title FROM claude.sessions s ORDER BY s.ended_at DESC LIMIT 96`)
  for (const s of sessions) {
    const chars = int(30_000, 260_000), costUsd = chars * 0.004 / 1000
    await q(`INSERT INTO claude.session_analyses (session_id, run_id, model, summary, workflows, input_chars, cost_usd, duration_ms, analyzed_at)
      VALUES ($1, $2, 'claude-opus-5-5', $3, '[]', $4, $5, $6, now() - interval '3 days')`, [s.session_id, run.run_id, `Worked on: ${s.title}.`, chars, costUsd, int(20_000, 140_000)])
    await q(`INSERT INTO claude.analysis_calls (run_id, session_id, kind, status, model, started_at, finished_at, prompt_chars, input_tokens, cache_creation_input_tokens, cache_read_input_tokens, output_tokens, cost_usd, duration_ms, findings, workflows)
      VALUES ($1, $2, 'session', 'success', 'claude-opus-5-5', now() - interval '3 days', now() - interval '3 days' + make_interval(secs => $3 / 1000.0), $4, $5, $9, $6, $7, $8, $3, 0, 0)`,
      [run.run_id, s.session_id, int(20_000, 140_000), chars, int(40, 400), int(chars / 4, chars / 3), int(900, 4000), costUsd, int(4000, 9000)])
  }
  await q(`UPDATE claude.sessions SET is_analyzed = true, analyzed_at = now() - interval '3 days' WHERE session_id = ANY($1)`, [sessions.map((s) => s.session_id)])
  await q(`UPDATE claude.analysis_runs SET cost_usd = (SELECT sum(cost_usd) FROM claude.analysis_calls WHERE run_id = $1) WHERE run_id = $1`, [run.run_id])

  const findingIds: Record<string, number[]> = {}
  for (const st of STORIES.filter((s) => s.after)) {
    const [m] = await q(`SELECT m.event_id, m.session_id, (SELECT si.skill_invocation_id FROM claude.skill_invocations si WHERE si.session_id = m.session_id LIMIT 1) AS inv
      FROM claude.messages m WHERE m.kind = 'prompt' AND m.text = $1 LIMIT 1`, [st.after])
    const kind = /don't|CONCURRENTLY|internal URL/.test(st.after) ? "correction" : "manual_follow_up"
    const title = st.skill === "deploy-preview" ? (st.after.includes("URL") ? "Post the public preview URL, not the internal one" : "Run migrations on the preview database before deploying")
      : st.skill === "pr-review" ? "Leave comments only; never approve" : "Create indexes CONCURRENTLY, outside a transaction"
    const [f] = await q(`INSERT INTO claude.skill_findings (session_id, run_id, skill_name, skill_invocation_id, kind, title, detail, suggested_change, evidence_event_id, evidence_quote, confidence)
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11) RETURNING finding_id`,
      [m.session_id, run.run_id, st.skill, m.inv, kind, title, `Right after ${st.skill} finished, you asked for this yourself.`, `Add a step: ${title.toLowerCase()}.`, m.event_id, st.after, st.after.includes("same as last time") || st.after.includes("again") ? "high" : "medium"])
    ;(findingIds[st.skill] ??= []).push(f.finding_id)
  }

  const [syn] = await q(`INSERT INTO claude.analysis_runs (kind, status, model, started_at, finished_at, cost_usd) VALUES ('synthesis', 'success', 'claude-opus-5-5', now() - interval '2 days', now() - interval '2 days' + interval '4 minutes', 1.84) RETURNING run_id`)
  const sha = (s: string) => createHash("sha256").update(s).digest("hex")
  const evidence = async (skill: string) => (await q(`SELECT DISTINCT session_id FROM claude.skill_findings WHERE skill_name = $1`, [skill])).map((r) => ({ session_id: r.session_id, note: "The skill skipped this step" }))
  const preview = SKILLS["deploy-preview"]
  const previewNew = preview
    .replace("2. Build the image", "2. Run the migrations against the preview database first: `kubectl -n previews exec deploy/web-$BRANCH -- npm run migrate`. The app 500s on a schema it doesn't expect.\n3. Build the image")
    .replace("3. Deploy:", "4. Deploy:").replace("4. Wait for the rollout", "5. Wait for the rollout")
    .replace("5. Comment the preview URL on the PR with `gh pr comment`.", "6. Comment the public preview URL on the PR (`https://$BRANCH.preview.acme.dev`), never the internal service address, with `gh pr comment`.")
  const migration = SKILLS["write-migration"]
  const migrationNew = migration.replace("- Never edit", "- Create indexes with `CREATE INDEX CONCURRENTLY` and mark the file `-- no-transaction`: the big tables (invoices, refunds) lock for minutes otherwise.\n- Never edit")
  const review = SKILLS["pr-review"]
  const reviewNew = review.replace("3. Leave inline comments with `gh pr review --comment`.", "3. Leave inline comments with `gh pr review --comment`. Never approve or request changes: approval happens after QA.")
  const proposals: [string, string, string, string, string, string, string][] = [
    ["deploy-preview", "Run preview migrations first, and post the public URL", preview, previewNew, "open", "Adds a migration step before the deploy and makes the PR comment use the public preview URL.", "high"],
    ["write-migration", "Create indexes concurrently", migration, migrationNew, "accepted", "Adds a rule for indexes on large tables.", "high"],
    ["pr-review", "Comment only, never approve", review, reviewNew, "applied", "Says reviews leave comments and never approve.", "medium"],
  ]
  const ids: Record<string, number> = {}
  for (const [name, title, base, next, status, summary, conf] of proposals) {
    const [r] = await q(`INSERT INTO claude.skill_proposals (run_id, kind, name, title, description, rationale, occurrence_count, evidence, finding_ids, confidence, status,
        rebuilt_skill_md, rebuilt_base_sha, rebuilt_base_md, rebuilt_summary, rebuilt_at, previous_skill_md, applied_at)
      VALUES ($1, 'skill_update', $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, now() - interval '2 days', $15, $16) RETURNING proposal_id`,
      [syn.run_id, name, title, summary, `Seen in ${findingIds[name]?.length ?? 1} conversations: right after the skill ran, you had to do this yourself.`, findingIds[name]?.length ?? 1,
        JSON.stringify(await evidence(name)), findingIds[name] ?? [], conf, status, next, sha(status === "applied" ? next : base), base, summary,
        status === "applied" ? base : null, status === "applied" ? new Date(Date.now() - DAY) : null])
    ids[name] = r.proposal_id
  }
  // The applied one is on disk, so Undo has something to undo.
  writeFileSync(path.join(home, ".claude/skills/pr-review/SKILL.md"), reviewNew)
  await q(`UPDATE claude.skill_findings SET status = 'applied' WHERE skill_name = 'pr-review'`)
  await q(`INSERT INTO claude.skill_proposals (run_id, kind, name, title, description, rationale, draft, rebuilt_skill_md, occurrence_count, evidence, confidence)
    VALUES ($1, 'new_skill', 'flaky-test-triage', 'Triage a flaky Playwright test', 'Re-run a failing test 20 times, collect traces, and bisect the cause.',
      'You did this by hand in 5 conversations: rerun, open the trace, check timing, add a wait or fix the selector.', $2, $2, 5, '[]', 'medium')`,
    [syn.run_id, `---\nname: flaky-test-triage\ndescription: Reproduce and fix a flaky Playwright test.\n---\n\n# Flaky test triage\n\n1. \`npx playwright test <file> --repeat-each=20 --trace=on\`.\n2. Open the failing trace and compare timings with a passing one.\n3. Prefer a web-first assertion over a fixed wait.\n`])

  const cases = await q(`SELECT finding_id, session_id, evidence_event_id, evidence_quote FROM claude.skill_findings WHERE skill_name = 'deploy-preview' ORDER BY finding_id`)
  const [bt] = await q(`INSERT INTO claude.backtests (proposal_id, status, runs, cases_total, cases_done, estimate_usd, cost_usd, started_at, finished_at)
    VALUES ($1, 'done', 2, $2, $2, 4.10, 3.62, now() - interval '20 hours', now() - interval '19 hours') RETURNING backtest_id`, [ids["deploy-preview"], cases.length])
  const verdicts = [
    ["fixed", "With the proposed skill Claude runs the migrations before deploying; with the current one it deploys straight away."],
    ["fixed", "The proposed skill runs the migration step first in both runs."],
    ["unclear", "Both versions stop at the deploy step before reaching the PR comment, so the URL can't be compared."],
  ]
  for (const [i, c] of cases.entries()) {
    const step = (text: string, cmd?: string) => [{ steps: [{ text }, ...(cmd ? [{ tool: "Bash", input: { command: cmd } }] : [])], cost: 0.6 }]
    await q(`INSERT INTO claude.backtest_cases (backtest_id, finding_id, session_id, cut_line, cut_event_id, cut_kind, prompt, original, control, candidate, verdict, regression, reason, cost_usd)
      VALUES ($1, $2, $3, 4, $4, 'skill_load', null, $5, $6, $7, $8, false, $9, $10)`,
      [bt.backtest_id, c.finding_id, c.session_id, c.evidence_event_id, JSON.stringify([{ tool: "Bash", input: { command: "make image TAG=$(git rev-parse --short HEAD)" } }]),
        JSON.stringify([...step("Building the image.", "make image TAG=$(git rev-parse --short HEAD)"), ...step("Building the image first.", "make image TAG=$(git rev-parse --short HEAD)")]),
        JSON.stringify([...step("Running the preview migrations before the deploy.", "kubectl -n previews exec deploy/web-$BRANCH -- npm run migrate"), ...step("Migrations first, then the image.", "kubectl -n previews exec deploy/web-$BRANCH -- npm run migrate")]),
        verdicts[i % 3][0], verdicts[i % 3][1], 1.2])
  }
  await q(`INSERT INTO claude.rate_limit_snapshots (source, five_hour_utilization, five_hour_resets_at, seven_day_utilization, seven_day_resets_at, raw)
    VALUES ('probe', 0.31, now() + interval '2 hours 10 minutes', 0.47, now() + interval '3 days', '{}')`)
  await db.end()
  console.log("analysis results seeded")
}

const [cmd, arg] = process.argv.slice(2)
if (cmd === "files" && arg) files(path.resolve(arg))
else if (cmd === "seed") await seedAnalysis()
else console.error("usage: node scripts/demo-data.ts files <home> | seed")

// Backtest a skill_update proposal: replay past conversations from just before each finding's evidence, once with the current
// SKILL.md and once with the proposed one, then have Claude judge whether the finding is handled. No tool runs.
//   node scripts/backtest.ts --proposal <id> [--findings 1,2] [--limit 5] [--runs 2] [--dry-run] [--backtest <id>]
// A replay rebuilds the conversation from claude.events up to the cut, with the skill's text swapped in where it loaded, writes it
// as a session file, and continues it with `claude -p --resume`, sending the cut line (a prompt, the skill's text, or a tool result)
// as the next message. It stops after Claude's first reply: its text and the tool calls it asked for, which a hook refuses.
import { spawn } from "node:child_process"
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { homedir } from "node:os"
import path from "node:path"
import { randomUUID } from "node:crypto"
import pg from "pg"
import { databaseUrl, HOME } from "../lib/local-db.ts"

const CLAUDE = process.env.CLAUDE_BIN ?? path.join(homedir(), ".local/bin/claude")
const PROJECTS = path.join(homedir(), ".claude/projects")
// One file per replay session id while its session file exists; scripts/ingest.ts skips those ids. Holds the session file's path.
const FORKS = path.join(HOME, "backtest-forks")
// The analyser's rate, about $0.004 per 1,000 characters, for a first read; repeats of the same prefix are mostly cache reads.
const USD_PER_CHAR = 0.004 / 1000
const BASE_CHARS = 60_000 // Claude Code's system prompt and tool list

const db = new pg.Pool({ connectionString: await databaseUrl(), max: 4 })
const q = async <T = Record<string, unknown>>(sql: string, params: unknown[] = []) => (await db.query(sql, params)).rows as T[]

type Line = Record<string, unknown> & { uuid?: string; type?: string; cwd?: string; message?: { role?: string; content?: unknown; model?: string } }
type Step = { text?: string; tool?: string; input?: unknown }
type Replay = { steps: Step[]; cost: number; error?: string }
type CutKind = "skill_load" | "prompt" | "tool_result"

const text = (content: unknown): string =>
  typeof content === "string" ? content
    : Array.isArray(content) ? content.map((b) => (b?.type === "text" ? b.text : b?.type === "tool_result" ? text(b.content) : "")).filter(Boolean).join("\n") : ""
const stripFrontmatter = (md: string) => md.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n?/, "").trim()
// What Claude Code injects when a skill loads: a base-directory line, SKILL.md without frontmatter, and any arguments.
function skillMessage(original: string, md: string) {
  const head = /^Base directory for this skill: .*\n\n/.exec(original)?.[0] ?? ""
  const args = /\n\nARGUMENTS: [\s\S]*$/.exec(original)?.[0] ?? ""
  return head + stripFrontmatter(md) + args
}
const withSkill = (content: unknown, md: string) =>
  Array.isArray(content) ? [{ type: "text", text: skillMessage(text(content), md) }] : skillMessage(text(content), md)

function toSteps(content: unknown): Step[] {
  if (!Array.isArray(content)) return typeof content === "string" && content ? [{ text: content }] : []
  return content.flatMap((b): Step[] => b?.type === "text" && b.text?.trim() ? [{ text: b.text }] : b?.type === "tool_use" ? [{ tool: b.name, input: b.input }] : [])
}

// ---------------------------------------------------------------- one case: a finding and where to cut its conversation
type Finding = { finding_id: number; session_id: string; title: string; kind: string; detail: string | null; evidence_quote: string | null; skill_body_event_id: string; evidence_event_id: string | null }
type Case = Finding & {
  transcript_id: number; cut_line: number; cut_event_id: string; cut_kind: CutKind; cut: Line; chain: Line[]; body_uuid: string; model: string; cwd: string; chars: number; original: Step[]
}

async function buildCase(f: Finding): Promise<Case | string> {
  const [body] = await q<{ transcript_id: number; line_no: number; uuid: string; kind: string }>(`
    SELECT e.transcript_id, e.line_no, e.uuid::text, t.kind::text FROM claude.events e JOIN claude.transcripts t USING (transcript_id) WHERE e.event_id = $1`, [f.skill_body_event_id])
  if (!body) return "the skill's text isn't in the archive"
  if (body.kind !== "main") return "the skill was loaded in a subagent, which can't be resumed"
  const [ev] = f.evidence_event_id ? await q<{ transcript_id: number; line_no: number }>(`
    SELECT e.transcript_id, e.line_no FROM claude.events e WHERE e.event_id = $1`, [f.evidence_event_id]) : []
  // Replay the step right before the evidence: the reply it's in when Claude's, the reply you reacted to when it's yours
  // (when you interrupted, the step you stopped, not the interruption).
  const [cut] = ev && ev.transcript_id === body.transcript_id && ev.line_no > body.line_no ? await q<{ line_no: number; kind: string; event_id: string }>(`
    SELECT e.line_no, m.kind::text, e.event_id::text FROM claude.messages m JOIN claude.events e USING (event_id)
    WHERE e.transcript_id = $1 AND e.line_no > $2 AND e.line_no < $3 AND NOT m.is_sidechain
      AND (m.kind = 'tool_result' OR m.kind IN ('prompt', 'slash_command') AND NOT m.is_meta AND m.text NOT LIKE '[Request interrupted%')
    ORDER BY e.line_no DESC LIMIT 1`, [body.transcript_id, body.line_no, ev.line_no]) : []
  const cutLine = cut?.line_no ?? body.line_no
  const cutKind: CutKind = !cut ? "skill_load" : cut.kind === "tool_result" ? "tool_result" : "prompt"

  // The conversation as Claude saw it at the cut: parentUuid back from the cut line, which drops rewound branches.
  const links = await q<{ line_no: number; uuid: string; parent: string | null }>(`
    SELECT line_no, uuid::text, raw->>'parentUuid' AS parent FROM claude.events WHERE transcript_id = $1 AND line_no <= $2 AND uuid IS NOT NULL ORDER BY line_no`, [body.transcript_id, cutLine])
  const byUuid = new Map(links.map((l) => [l.uuid, l]))
  const cutLink = links.find((l) => l.line_no === cutLine)
  if (!cutLink) return "the cut point has no line id"
  const lineNos: number[] = []
  for (let l = cutLink.parent ? byUuid.get(cutLink.parent) : undefined; l; l = l.parent ? byUuid.get(l.parent) : undefined) lineNos.push(l.line_no)
  lineNos.reverse()
  if (cutLine !== body.line_no && !lineNos.includes(body.line_no)) return "the skill's text was compacted away before this point"
  const rows = await q<{ line_no: number; raw: Line }>(`SELECT line_no, raw FROM claude.events WHERE transcript_id = $1 AND line_no = ANY($2::int[]) ORDER BY line_no`, [body.transcript_id, [...lineNos, cutLine]])
  const chain = rows.filter((r) => r.line_no !== cutLine).map((r) => r.raw)
  const cutRaw = rows.find((r) => r.line_no === cutLine)!.raw
  if (!cutRaw.message?.content) return "the line at the cut has no message"
  const model = [...chain].reverse().find((l) => l.type === "assistant" && l.message?.model && l.message.model !== "<synthetic>")?.message?.model ?? "claude-opus-5-5"

  // What Claude did after the cut in the real conversation, up to your next prompt.
  const after = await q<{ raw: Line }>(`
    SELECT e.raw FROM claude.events e WHERE e.transcript_id = $1 AND e.line_no > $2 AND e.raw->>'type' = 'assistant'
      AND e.line_no < coalesce((SELECT min(e2.line_no) FROM claude.messages m JOIN claude.events e2 USING (event_id)
                                WHERE e2.transcript_id = $1 AND e2.line_no > $2 AND m.kind IN ('prompt', 'slash_command') AND NOT m.is_meta), 2147483647)
    ORDER BY e.line_no LIMIT 60`, [body.transcript_id, cutLine])

  const chars = [...chain, cutRaw].reduce((a, l) => a + JSON.stringify(l.message?.content ?? "").length, 0)
  return { ...f, transcript_id: body.transcript_id, cut_line: cutLine, cut_event_id: cut?.event_id ?? f.skill_body_event_id, cut_kind: cutKind, cut: cutRaw, chain, body_uuid: body.uuid, model,
    cwd: cutRaw.cwd ?? "", chars, original: after.flatMap((r) => toSteps(r.raw.message?.content)) }
}

// ---------------------------------------------------------------- one replay
// Every tool call is refused before it runs, and continue:false ends the replay there (checked: a Bash `touch` is blocked even with
// permissions bypassed). User and project settings, hooks, plugins and MCP servers aren't loaded.
const STOP = "Backtest replay: tools are disabled."
const HOOK_OUT = JSON.stringify({ continue: false, stopReason: STOP, hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "deny", permissionDecisionReason: STOP } })
const BLOCK_ALL = JSON.stringify({ hooks: { PreToolUse: [{ matcher: "*", hooks: [{ type: "command", command: `echo '${HOOK_OUT}'` }] }] } })

// A replay killed before its cleanup leaves a session file; remove those before they're mistaken for conversations.
function sweepForks() {
  for (const id of existsSync(FORKS) ? readdirSync(FORKS) : []) {
    try { rmSync(readFileSync(path.join(FORKS, id), "utf8"), { force: true }) } catch { /* already gone */ }
    rmSync(path.join(FORKS, id), { force: true })
  }
}

async function replay(c: Case, skillMd: string): Promise<Replay> {
  // The conversation's own folder, so the system prompt and CLAUDE.md match what Claude saw then.
  const cwd = c.cwd && existsSync(c.cwd) ? c.cwd : homedir()
  const id = randomUUID()
  const file = path.join(PROJECTS, cwd.replace(/[^a-zA-Z0-9]/g, "-"), `${id}.jsonl`)
  mkdirSync(FORKS, { recursive: true })
  writeFileSync(path.join(FORKS, id), file)
  try {
    mkdirSync(path.dirname(file), { recursive: true })
    const lines = c.chain.map((l) => JSON.stringify(l.uuid === c.body_uuid ? { ...l, sessionId: id, message: { ...l.message, content: withSkill(l.message?.content, skillMd) } } : { ...l, sessionId: id }))
    writeFileSync(file, lines.join("\n") + "\n")
    const content = c.cut_kind === "skill_load" ? withSkill(c.cut.message!.content, skillMd) : c.cut.message!.content
    return await runReplay(cwd, id, c.model, content)
  } finally {
    rmSync(file, { force: true })
    rmSync(path.join(FORKS, id), { force: true })
  }
}

// Stop (from the proposal page): end the replay in flight and remove its session file.
let live: ReturnType<typeof spawn> | null = null
process.on("SIGTERM", () => { live?.kill("SIGTERM"); sweepForks(); process.exit(1) })

function runReplay(cwd: string, id: string, model: string, content: unknown): Promise<Replay> {
  const args = ["-p", "--resume", id, "--model", model, "--input-format", "stream-json", "--output-format", "stream-json", "--verbose",
    "--setting-sources", "", "--strict-mcp-config", "--permission-mode", "default", "--settings", BLOCK_ALL]
  return new Promise((resolve) => {
    const child = (live = spawn(CLAUDE, args, { cwd, stdio: ["pipe", "pipe", "pipe"] }))
    let out = "", err = "", refused = false, cost = 0
    const steps: Step[] = []
    const timer = setTimeout(() => child.kill("SIGTERM"), 10 * 60_000)
    child.stdout.on("data", (d) => {
      out += d
      const end = out.lastIndexOf("\n")
      if (end < 0) return
      for (const l of out.slice(0, end).split("\n")) {
        let e
        try { e = JSON.parse(l) } catch { continue }
        // Claude's first reply is everything before the refused tool call comes back. Anything after it means the hook didn't stop the run.
        if (e.type === "assistant") { if (refused) child.kill("SIGTERM"); else steps.push(...toSteps(e.message?.content)) }
        if (e.type === "user") refused = true
        if (e.type === "result") cost = e.total_cost_usd ?? 0
      }
      out = out.slice(end + 1)
    })
    child.stderr.on("data", (d) => (err += d))
    child.on("close", (code) => {
      clearTimeout(timer)
      resolve(steps.length ? { steps, cost } : { steps, cost, error: err.slice(-400) || `claude exited ${code}` })
    })
    child.stdin.end(JSON.stringify({ type: "user", message: { role: "user", content }, parent_tool_use_id: null, session_id: id }) + "\n")
  })
}

// ---------------------------------------------------------------- judging
const VERDICT = {
  type: "object", additionalProperties: false, required: ["verdict", "regression", "reason"],
  properties: {
    verdict: { type: "string", enum: ["fixed", "not_fixed", "unclear"], description: "fixed: the proposed skill's replies handle the finding where the current skill's don't. not_fixed: the problem is still there. unclear: the replies don't get far enough to tell." },
    regression: { type: "boolean", description: "The proposed skill's replies are worse than the current one's in some other way." },
    reason: { type: "string", description: "One or two plain sentences, quoting the replies where it helps." },
  },
}
type Verdict = { verdict: "fixed" | "not_fixed" | "unclear"; regression: boolean; reason: string }

const show = (steps: Step[], max = 6000) => {
  const s = steps.map((x) => (x.tool ? `[calls ${x.tool}] ${JSON.stringify(x.input).slice(0, 800)}` : x.text)).join("\n\n")
  return s.length > max ? s.slice(0, max) + "\n[…cut]" : s || "(nothing)"
}
const CUT = { skill_load: "The skill had just loaded.", prompt: "The user had just written:", tool_result: "A tool had just returned:" }

async function judge(c: Case, control: Replay[], candidate: Replay[]): Promise<{ v: Verdict; cost: number }> {
  const system = "You evaluate a change to a Claude Code skill (SKILL.md). A past conversation was replayed up to one point, with the current skill and with the proposed one, and Claude's next reply was recorded each time. Tools were disabled, so a reply ends at the first tool calls it asks for; judge from what it says and which calls it asks for, with their inputs. Replays resume an old session, so a reply may mention re-checking state or a session being cut off; that is the same for both and not a fault."
  const runs = (label: string, rs: Replay[]) => rs.map((r, i) => `### ${label}, run ${i + 1}\n${r.error ? `(failed: ${r.error})` : show(r.steps)}`).join("\n\n")
  const prompt = [
    `## The finding (what went wrong in the real conversation)\nKind: ${c.kind}\n${c.title}\n${c.detail ?? ""}${c.evidence_quote ? `\nEvidence: "${c.evidence_quote}"` : ""}`,
    `## Where the replay starts\n${CUT[c.cut_kind]}${c.cut_kind === "skill_load" ? "" : `\n${text(c.cut.message?.content).slice(0, 3000)}`}`,
    `## What Claude did in the real conversation from there\n${show(c.original, 4000)}`,
    runs("Current skill", control), runs("Proposed skill", candidate),
    "Is the finding handled by the proposed skill's replies (fixed), still present (not_fixed), or impossible to tell from one reply (unclear)? Flag a regression if the proposed replies are worse in another way.",
  ].join("\n\n")
  const args = ["-p", "--model", process.env.ANALYSIS_MODEL ?? "claude-opus-5-5", "--output-format", "json", "--tools", "", "--no-session-persistence",
    "--setting-sources", "", "--strict-mcp-config", "--system-prompt", system, "--json-schema", JSON.stringify(VERDICT)]
  const out = await new Promise<string>((resolve, reject) => {
    const child = spawn(CLAUDE, args, { stdio: ["pipe", "pipe", "pipe"] })
    let s = ""
    child.stdout.on("data", (d) => (s += d))
    child.on("error", reject)
    child.on("close", () => resolve(s))
    child.stdin.end(prompt)
  })
  const r = JSON.parse(out || "{}")
  if (r.is_error || !r.structured_output) throw new Error(`The judge call failed: ${r.result ?? out.slice(-300)}`)
  return { v: r.structured_output, cost: r.total_cost_usd ?? 0 }
}

// ---------------------------------------------------------------- main
const flag = (n: string) => { const i = process.argv.indexOf(`--${n}`); return i > 0 ? process.argv[i + 1] : undefined }
const proposalId = Number(flag("proposal"))
const runs = Math.max(1, Math.min(Number(flag("runs") ?? 2), 5))
const limit = Number(flag("limit") ?? 5)
const only = flag("findings")?.split(",").map(Number)
const dry = process.argv.includes("--dry-run")
let backtestId = Number(flag("backtest")) || null

async function plan(proposal: number, max: number, findingIds?: number[]) {
  const [p] = await q<{ name: string; md: string | null; base: string | null; finding_ids: string[] }>(`
    SELECT name, rebuilt_skill_md AS md, rebuilt_base_md AS base, finding_ids FROM claude.skill_proposals WHERE proposal_id = $1 AND kind = 'skill_update'`, [proposal])
  if (!p) throw new Error("Usage: node scripts/backtest.ts --proposal <id of a skill update> [--findings 1,2] [--limit 5] [--runs 2] [--dry-run]")
  if (!p.md || !p.base) throw new Error("This proposal has no rebuilt SKILL.md yet. Open it in Insights so it's rebuilt, then backtest.")
  // Most confident first, one per moment, so five cases are five different points in your conversations.
  const findings = await q<Finding>(`
    SELECT f.finding_id::int, f.session_id::text, f.title, f.kind::text, f.detail, f.evidence_quote, si.skill_body_event_id::text, f.evidence_event_id::text
    FROM claude.skill_findings f LEFT JOIN claude.skill_invocations si USING (skill_invocation_id)
    WHERE f.finding_id = ANY($1::bigint[]) AND ($2::int[] IS NULL OR f.finding_id = ANY($2::int[]))
    ORDER BY f.confidence = 'high' DESC, f.confidence = 'medium' DESC, f.created_at DESC`, [p.finding_ids, findingIds ?? null])
  const cases: Case[] = []
  const skipped: { finding_id: number; why: string }[] = []
  const seen = new Set<string>()
  for (const f of findings) {
    if (cases.length >= max) break
    if (!f.skill_body_event_id) { skipped.push({ finding_id: f.finding_id, why: "the conversation has no record of where the skill loaded" }); continue }
    const c = await buildCase(f)
    if (typeof c === "string") { skipped.push({ finding_id: f.finding_id, why: c }); continue }
    const key = `${c.transcript_id}:${c.cut_line}`
    if (seen.has(key)) { skipped.push({ finding_id: f.finding_id, why: "same moment as another finding" }); continue }
    seen.add(key)
    cases.push(c)
  }
  // Per case: one full read per variant, cache reads for the repeats, and the judge.
  const estimate = cases.reduce((a, c) => a + (c.chars + BASE_CHARS) * USD_PER_CHAR * (2 + 0.2 * (runs - 1)) + 20_000 * USD_PER_CHAR, 0)
  return { p, cases, skipped, estimate }
}

try {
  sweepForks()
  const { p, cases, skipped, estimate } = await plan(proposalId, limit, only)
  if (dry) {
    console.log(JSON.stringify({ proposal: proposalId, skill: p.name, runs, estimate_usd: Number(estimate.toFixed(2)),
      cases: cases.map((c) => ({ finding: c.finding_id, title: c.title, session: c.session_id, cut: `${c.cut_kind} at line ${c.cut_line}`, chars: c.chars, model: c.model })), skipped }, null, 2))
  } else {
    if (!cases.length) throw new Error(`None of this proposal's findings can be replayed: ${skipped.map((s) => `#${s.finding_id} ${s.why}`).join("; ")}`)
    if (!backtestId) [{ id: backtestId }] = await q<{ id: number }>(`INSERT INTO claude.backtests (proposal_id, runs) VALUES ($1, $2) RETURNING backtest_id::int AS id`, [proposalId, runs])
    await q(`UPDATE claude.backtests SET cases_total = $2, skipped = $3, estimate_usd = $4, pid = $5 WHERE backtest_id = $1`, [backtestId, cases.length, JSON.stringify(skipped), estimate, process.pid])
    let total = 0
    for (const c of cases) {
      const control: Replay[] = [], candidate: Replay[] = []
      for (let i = 0; i < runs; i++) {
        control.push(await replay(c, p.base!))
        candidate.push(await replay(c, p.md!))
      }
      let verdict: Verdict | null = null, judgeCost = 0, error: string | null = null
      if (control.every((r) => r.error) || candidate.every((r) => r.error)) error = [...control, ...candidate].find((r) => r.error)!.error!
      else {
        try { ({ v: verdict, cost: judgeCost } = await judge(c, control, candidate)) } catch (e) { error = (e as Error).message }
      }
      const cost = [...control, ...candidate].reduce((a, r) => a + r.cost, judgeCost)
      total += cost
      await q(`INSERT INTO claude.backtest_cases (backtest_id, finding_id, session_id, cut_line, cut_event_id, cut_kind, prompt, original, control, candidate, verdict, regression, reason, error, cost_usd)
               VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15)
               ON CONFLICT (backtest_id, finding_id) DO UPDATE SET (session_id, cut_line, cut_event_id, cut_kind, prompt, original, control, candidate, verdict, regression, reason, error, cost_usd) =
                 (EXCLUDED.session_id, EXCLUDED.cut_line, EXCLUDED.cut_event_id, EXCLUDED.cut_kind, EXCLUDED.prompt, EXCLUDED.original, EXCLUDED.control, EXCLUDED.candidate, EXCLUDED.verdict, EXCLUDED.regression, EXCLUDED.reason, EXCLUDED.error, EXCLUDED.cost_usd)`,
        [backtestId, c.finding_id, c.session_id, c.cut_line, c.cut_event_id, c.cut_kind, c.cut_kind === "skill_load" ? null : text(c.cut.message?.content).slice(0, 4000),
         JSON.stringify(c.original), JSON.stringify(control), JSON.stringify(candidate), verdict?.verdict ?? null, verdict?.regression ?? null, verdict?.reason ?? null, error, cost])
      await q(`UPDATE claude.backtests SET cases_done = cases_done + 1, cost_usd = $2 WHERE backtest_id = $1`, [backtestId, total])
      console.log(`#${c.finding_id} (${c.cut_kind}): ${verdict ? `${verdict.verdict}${verdict.regression ? ", regression" : ""}. ${verdict.reason}` : `failed: ${error}`}`)
    }
    await q(`UPDATE claude.backtests SET status = 'done', finished_at = now() WHERE backtest_id = $1`, [backtestId])
    console.log(`backtest ${backtestId} done, $${total.toFixed(2)}`)
  }
} catch (e) {
  console.error((e as Error).message)
  if (backtestId) await q(`UPDATE claude.backtests SET status = 'failed', finished_at = now(), error = $2 WHERE backtest_id = $1`, [backtestId, (e as Error).message]).catch(() => {})
  process.exitCode = 1
} finally {
  await db.end()
}

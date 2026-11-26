// Hindsight analyser: reviews past Claude Code conversations to improve skills.
//   node scripts/analyze.ts sessions [--run <id>] [--limit N] [--session <uuid>] [--force] [--concurrency N] [--dry-run [--show]]
//   node scripts/analyze.ts synthesize
//   node scripts/analyze.ts rebuild --proposal <id> | --pending   (full SKILL.md with a proposal applied, for the diff and Apply)
//   node scripts/analyze.ts limits        (one tiny call to read the plan's usage windows)
// Calls Claude through headless Claude Code (`claude -p`) on the existing login: no tools, no MCP,
// no user settings/hooks, nothing written to ~/.claude/projects (so its runs never get ingested).
import { spawn } from "node:child_process"
import { createHash } from "node:crypto"
import { readFileSync, readdirSync, existsSync } from "node:fs"
import { homedir } from "node:os"
import path from "node:path"
import pg from "pg"
import { bashSignature, sampleForTool } from "../lib/tool-signature.ts"
import { normalise, resetDeadline, usageStopReason, type Settings } from "../lib/settings-schema.ts"

// Set from Settings in main(); ANALYSIS_MODEL still wins for one-off runs.
let MODEL = process.env.ANALYSIS_MODEL ?? "claude-opus-5-5"
let SETTINGS: Settings = normalise(null)
const CLAUDE = process.env.CLAUDE_BIN ?? path.join(homedir(), ".local/bin/claude")
const MAX_TRANSCRIPT_CHARS = 250_000
const LOCK_KEY = 74_210_031 // pg advisory lock: one analyser at a time

const db = new pg.Pool({ connectionString: process.env.DATABASE_URL ?? "postgres://postgres:postgres@127.0.0.1:5432/claude_history", max: 6 })
const q = async <T = Record<string, unknown>>(sql: string, params: unknown[] = []) => (await db.query(sql, params)).rows as T[]

// ---------------------------------------------------------------- claude -p
type Usage = { input: number; cacheWrite: number; cacheRead: number; output: number; thinking: number; apiMs: number }
type ClaudeResult<T> = { output: T; cost: number; ms: number; usage: Usage }

type RateLimitInfo = {
  status?: string; overageStatus?: string
  unifiedWindows?: Record<string, { utilization?: number; resetsAt?: number; status?: string }>
}

// Plan usage windows, as reported in the stream's rate_limit_event. Account-wide, so interactive use counts too.
async function recordRateLimit(info: RateLimitInfo | undefined, source: "analysis" | "probe") {
  if (!info?.unifiedWindows) return
  const w = info.unifiedWindows
  const ts = (s?: number) => (s ? new Date(s * 1000) : null)
  await q(`
    INSERT INTO claude.rate_limit_snapshots (source, five_hour_utilization, five_hour_resets_at, five_hour_status,
      seven_day_utilization, seven_day_resets_at, seven_day_status, status, overage_status, raw)
    VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
    [source, w.five_hour?.utilization ?? null, ts(w.five_hour?.resetsAt), w.five_hour?.status ?? null,
     w.seven_day?.utilization ?? null, ts(w.seven_day?.resetsAt), w.seven_day?.status ?? null,
     info.status ?? null, info.overageStatus ?? null, JSON.stringify(info)])
}

type StreamResult = {
  is_error?: boolean; result?: string; structured_output?: unknown; total_cost_usd?: number; duration_ms?: number; duration_api_ms?: number
  usage?: { input_tokens?: number; cache_creation_input_tokens?: number; cache_read_input_tokens?: number; output_tokens?: number; output_tokens_details?: { thinking_tokens?: number } }
}

// stream-json (not json) because only the stream carries the rate_limit_event.
type Progress = { answer: number; thinking: number }

// ---------------------------------------------------------------- stopping (Stop now / stop before the limit resets)
// claude -p processes in flight, so a stop can kill them instead of letting them spill into the next usage window.
const LIVE = new Set<ReturnType<typeof spawn>>()
let stopReason: string | null = null
// Usage limit from Settings reached: start nothing new, but let running calls finish (they're mostly paid for).
let softStopReason: string | null = null
const STOP_NEW_MS = 120_000 // start nothing that would likely still be running at the stop time
const KILL_EARLY_MS = 30_000

// Polls the run's stop_at (set from the UI, or by --stop-at). Two stages: no new work, then kill what's running.
async function currentResetDeadline() {
  const [w] = await q<{ five: Date | null; seven: Date | null }>(`
    SELECT five_hour_resets_at AS five, seven_day_resets_at AS seven FROM claude.rate_limit_snapshots ORDER BY captured_at DESC LIMIT 1`).catch(() => [])
  return w ? resetDeadline(SETTINGS, w.five, w.seven) : null
}

function watchStop(runId: number, usageLimits = true) {
  let stopAt: number | null = null
  const check = async () => {
    const [r] = await q<{ stop_at: Date | null; stop_reason: string | null }>(`SELECT stop_at, stop_reason FROM claude.analysis_runs WHERE run_id = $1`, [runId]).catch(() => [])
    stopAt = r?.stop_at ? new Date(r.stop_at).getTime() : null
    // Window resets from Settings: adopt the earliest as this run's stop time, written to the row so the run page shows it.
    if (usageLimits) {
      const d = await currentResetDeadline()
      if (d && (stopAt == null || d.at.getTime() < stopAt)) {
        stopAt = d.at.getTime()
        if (r) r.stop_reason = d.reason
        await q(`UPDATE claude.analysis_runs SET stop_at = $2, stop_reason = $3 WHERE run_id = $1`, [runId, d.at, d.reason]).catch(() => {})
      }
    }
    // Every call refreshes the usage reading, so this tracks the window as the batch spends it. A reading counts until its window resets.
    if (usageLimits && !softStopReason) {
      const [u] = await q<{ five: number | null; seven: number | null }>(`
        SELECT CASE WHEN five_hour_resets_at > now() THEN five_hour_utilization::float END AS five,
               CASE WHEN seven_day_resets_at > now() THEN seven_day_utilization::float END AS seven
        FROM claude.rate_limit_snapshots ORDER BY captured_at DESC LIMIT 1`).catch(() => [])
      softStopReason = u ? usageStopReason(SETTINGS, u.five, u.seven) : null
    }
    if (stopAt && Date.now() >= stopAt - KILL_EARLY_MS && !stopReason) {
      stopReason = r?.stop_reason ?? "Stopped."
      for (const child of LIVE) child.kill("SIGTERM")
    }
  }
  const timer = setInterval(check, 3000)
  return {
    ready: check(),
    noNewWork: () => !!stopReason || !!softStopReason || (stopAt != null && Date.now() + STOP_NEW_MS >= stopAt),
    stop: () => clearInterval(timer),
  }
}
function runClaude(model: string, system: string, prompt: string, schema?: object, onProgress?: (p: Progress) => void) {
  const args = [
    "-p", "--model", model, "--output-format", "stream-json", "--verbose", "--include-partial-messages", "--tools", "", "--no-session-persistence",
    "--setting-sources", "", "--strict-mcp-config", "--system-prompt", system,
    ...(schema ? ["--json-schema", JSON.stringify(schema)] : []),
  ]
  return new Promise<{ result: StreamResult; rateLimit?: RateLimitInfo; code: number | null; stderr: string }>((resolve, reject) => {
    const child = spawn(CLAUDE, args, { stdio: ["pipe", "pipe", "pipe"] })
    LIVE.add(child)
    let out = "", err = "", seen = 0
    const progress: Progress = { answer: 0, thinking: 0 }
    const timer = setTimeout(() => child.kill("SIGTERM"), 15 * 60_000)
    child.stdout.on("data", (d) => {
      out += d
      if (!onProgress) return
      // Count streamed deltas from complete lines only; the run page shows them as live movement.
      const end = out.lastIndexOf("\n")
      for (const l of out.slice(seen, end).split("\n")) {
        if (!l.includes('"content_block_delta"')) continue
        try {
          const dl = JSON.parse(l).event?.delta
          if (dl?.type === "thinking_delta") progress.thinking += dl.thinking?.length ?? 0
          else progress.answer += (dl?.partial_json ?? dl?.text ?? "").length
        } catch { /* partial line */ }
      }
      seen = end + 1
      onProgress(progress)
    })
    child.stderr.on("data", (d) => (err += d))
    child.on("error", reject)
    child.on("close", (code) => {
      clearTimeout(timer)
      LIVE.delete(child)
      const events = out.split("\n").filter(Boolean).flatMap((l) => { try { return [JSON.parse(l)] } catch { return [] } })
      const result = events.filter((e) => e.type === "result").at(-1) ?? {}
      const rateLimit = events.filter((e) => e.type === "rate_limit_event").at(-1)?.rate_limit_info
      resolve({ result, rateLimit, code, stderr: err })
    })
    child.stdin.end(prompt)
  })
}

async function askClaude<T>(system: string, prompt: string, schema: object, callId?: string): Promise<ClaudeResult<T>> {
  let last = 0
  const onProgress = callId ? (p: Progress) => {
    if (Date.now() - last < 2000) return
    last = Date.now()
    q(`UPDATE claude.analysis_calls SET streamed_chars = $2, thinking_chars = $3, progress_at = clock_timestamp() WHERE call_id = $1`, [callId, p.answer, p.thinking]).catch(() => {})
  } : undefined
  const { result: r, rateLimit, code, stderr } = await runClaude(MODEL, system, prompt, schema, onProgress)
  await recordRateLimit(rateLimit, "analysis").catch(() => {})
  if (r.is_error || !r.structured_output) {
    throw new Error(`claude -p failed (exit ${code}): ${r.result ?? "no structured output"} ${stderr.slice(-500)}`)
  }
  const u = r.usage ?? {}
  return {
    output: r.structured_output as T, cost: r.total_cost_usd ?? 0, ms: r.duration_ms ?? 0,
    usage: { input: u.input_tokens ?? 0, cacheWrite: u.cache_creation_input_tokens ?? 0, cacheRead: u.cache_read_input_tokens ?? 0,
             output: u.output_tokens ?? 0, thinking: u.output_tokens_details?.thinking_tokens ?? 0, apiMs: r.duration_api_ms ?? 0 },
  }
}

// A minimal call whose only purpose is to read the current plan usage (Check now).
async function probeRateLimits() {
  const model = process.env.LIMITS_PROBE_MODEL ?? MODEL
  const { rateLimit, result } = await runClaude(model, "Reply with the single word ok.", "ok")
  if (!rateLimit) throw new Error(`Claude Code did not report rate limits${result.result ? `: ${result.result}` : ""}`)
  await recordRateLimit(rateLimit, "probe")
  return { rateLimit, cost: result.total_cost_usd ?? 0 }
}

// ---------------------------------------------------------------- skill catalogue (your skills on disk)
type SkillDoc = { name: string; description: string; body: string }

function frontmatterDescription(md: string) {
  const fm = md.match(/^---\n([\s\S]*?)\n---/)?.[1] ?? ""
  return fm.match(/^description:\s*(.+)$/m)?.[1]?.replace(/^["']|["']$/g, "").trim() ?? ""
}

function userSkills(): SkillDoc[] {
  const dir = path.join(homedir(), ".claude/skills")
  if (!existsSync(dir)) return []
  return readdirSync(dir, { withFileTypes: true })
    .filter((d) => d.isDirectory() && existsSync(path.join(dir, d.name, "SKILL.md")))
    .map((d) => {
      const body = readFileSync(path.join(dir, d.name, "SKILL.md"), "utf8")
      return { name: d.name, description: frontmatterDescription(body), body }
    })
}

// Current SKILL.md if it is on disk, else the copy that was injected into the conversation.
function skillText(baseDir: string | null, injected: string | null) {
  const file = baseDir ? path.join(baseDir, "SKILL.md") : null
  if (file && existsSync(file)) return { text: readFileSync(file, "utf8"), source: file }
  return { text: (injected ?? "").replace(/^Base directory for this skill:[^\n]*\n/, ""), source: "copy injected in the conversation" }
}

const cap = (s: string | null | undefined, n: number) => {
  const t = (s ?? "").trim()
  return t.length > n ? `${t.slice(0, n)} …[${t.length - n} more chars]` : t
}

// ---------------------------------------------------------------- call log (claude.analysis_calls)
async function startCall(runId: number, kind: "session" | "synthesis" | "rebuild" | "tool", sessionId: string | null, promptChars: number) {
  const [r] = await q<{ call_id: string }>(`
    INSERT INTO claude.analysis_calls (run_id, session_id, kind, model, prompt_chars) VALUES ($1, $2, $3, $4, $5) RETURNING call_id::text`,
    [runId, sessionId, kind, MODEL, promptChars])
  return r.call_id
}

const finishCall = (db: pg.Pool | pg.PoolClient, callId: string, r: ClaudeResult<unknown>, counts: { findings?: number; workflows?: number; proposals?: number }) =>
  db.query(`
    UPDATE claude.analysis_calls SET status = 'success', finished_at = clock_timestamp(),
      input_tokens = $2, cache_creation_input_tokens = $3, cache_read_input_tokens = $4, output_tokens = $5, thinking_tokens = $6,
      cost_usd = $7, duration_ms = $8, api_duration_ms = $9, findings = $10, workflows = $11, proposals = $12
    WHERE call_id = $1`,
    [callId, r.usage.input, r.usage.cacheWrite, r.usage.cacheRead, r.usage.output, r.usage.thinking, r.cost, r.ms, r.usage.apiMs,
     counts.findings ?? null, counts.workflows ?? null, counts.proposals ?? null])

const failCall = (callId: string, e: unknown) =>
  q(`UPDATE claude.analysis_calls SET status = 'failed', finished_at = clock_timestamp(), error = $2 WHERE call_id = $1`, [callId, stopReason ?? String((e as Error)?.message ?? e).slice(0, 4000)])

// ---------------------------------------------------------------- pass 1: one conversation
const FINDING_KINDS = ["manual_follow_up", "correction", "skill_failure", "missing_instruction", "outdated_instruction", "other"]

const SESSION_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["summary", "skill_findings", "workflows"],
  properties: {
    summary: { type: "string", description: "2-4 sentences: what the user was doing and how it went." },
    skill_findings: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["skill_name", "invocation_event_id", "kind", "title", "detail", "suggested_change", "evidence_event_id", "evidence_quote", "confidence"],
        properties: {
          skill_name: { type: "string" },
          invocation_event_id: { type: ["integer", "null"], description: "e-number of the SKILL line this finding is about." },
          kind: { type: "string", enum: FINDING_KINDS },
          title: { type: "string", description: "One line, imperative, what the skill should do differently." },
          detail: { type: "string", description: "What happened, in 1-3 sentences." },
          suggested_change: { type: "string", description: "Concrete edit to SKILL.md: the step, command or rule to add or change." },
          evidence_event_id: { type: ["integer", "null"], description: "e-number of the message that shows it, usually the user's follow-up." },
          evidence_quote: { type: "string", description: "Short exact quote from that message." },
          confidence: { type: "string", enum: ["low", "medium", "high"] },
        },
      },
    },
    workflows: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["name", "description", "steps", "trigger_phrases", "covered_by_skill", "event_ids"],
        properties: {
          name: { type: "string", description: "kebab-case name for the procedure." },
          description: { type: "string" },
          steps: { type: "array", items: { type: "string" } },
          trigger_phrases: { type: "array", items: { type: "string" }, description: "How the user asked for it, quoted." },
          covered_by_skill: { type: ["string", "null"], description: "Skill that already does this, if any." },
          event_ids: { type: "array", items: { type: "integer" } },
        },
      },
    },
  },
} as const

const SESSION_SYSTEM = `You review one of a developer's past Claude Code sessions to improve their skills (reusable SKILL.md instruction files Claude loads on demand).

You get the session as a transcript. Every line starts with [eN], the id of that message. SKILL lines mark where a skill was loaded; its current SKILL.md is included above the transcript. Successful tool calls are left out and shown only as "… ran N tools" counts; failed tool calls are listed with their error.

Find three things:
1. manual_follow_up: after a skill ran, the user had to ask for, or do themselves, a step the skill could have done (e.g. "now also add the label", "you forgot to rebase", the user running a command by hand). This is the most important signal.
2. Skill changes: the user corrected what the skill did (correction), a step failed because the skill's instructions were wrong (skill_failure), or Claude had to improvise because SKILL.md was missing or contradicting something (missing_instruction / outdated_instruction).
3. workflows: repeatable multi-step procedures the user had Claude perform in this session, whether or not a skill covered them. Only real procedures someone would do again, not one-off debugging.

Rules:
- Every finding must point to the message that proves it (evidence_event_id) and quote it exactly. No evidence, no finding.
- Judge against the SKILL.md text given. Don't suggest what it already says.
- suggested_change must be specific enough to paste into SKILL.md.
- Ignore problems caused by the environment (network, flaky CI, permissions) unless the skill should handle them.
- Empty arrays are a fine answer. Prefer fewer, solid findings over many weak ones.`

type SessionOut = {
  summary: string
  skill_findings: { skill_name: string; invocation_event_id: number | null; kind: string; title: string; detail: string; suggested_change: string; evidence_event_id: number | null; evidence_quote: string; confidence: string }[]
  workflows: { name: string; description: string; steps: string[]; trigger_phrases: string[]; covered_by_skill: string | null; event_ids: number[] }[]
}

type Line = { id: string; kind: string; text: string | null; at: Date; tool_name: string | null; summary: string | null; status: string | null; result_text: string | null; skill_name: string | null; skill_args: string | null; skill_source: string | null }

async function buildSessionPrompt(sessionId: string) {
  const [s] = await q<{ title: string; project: string; cwd: string | null; started_at: Date; ended_at: Date }>(`
    SELECT coalesce(nullif(s.custom_title, ''), s.ai_title, 'Untitled') AS title, p.dir_name AS project, s.cwd, s.started_at, s.ended_at
    FROM claude.sessions s JOIN claude.projects p USING (project_id) WHERE s.session_id = $1`, [sessionId])

  const lines = await q<Line>(`
    SELECT m.event_id::text AS id, m.kind::text, m.text, m.occurred_at AS at,
           c.tool_name, left(coalesce(c.input ->> 'command', c.input ->> 'file_path', c.input ->> 'pattern', c.input ->> 'url', c.input ->> 'description', c.input ->> 'prompt', ''), 300) AS summary,
           c.status::text, CASE WHEN c.status = 'error' THEN left(c.result_text, 400) END AS result_text,
           si.skill_name, si.args AS skill_args, si.source::text AS skill_source
    FROM claude.messages m
    JOIN claude.events e USING (event_id)
    JOIN claude.transcripts t ON t.transcript_id = m.transcript_id AND t.kind = 'main'
    LEFT JOIN claude.tool_calls c ON c.call_event_id = m.event_id
    LEFT JOIN claude.skill_invocations si ON si.tool_call_id = c.tool_call_id OR si.slash_command_event_id = m.event_id
    WHERE m.session_id = $1 AND NOT m.is_inherited
      AND m.kind IN ('prompt', 'slash_command', 'command_output', 'assistant_text', 'assistant_tool_use', 'compact_summary', 'assistant_error')
    ORDER BY e.line_no`, [sessionId])

  const skills = await q<{ skill_name: string; skill_base_dir: string | null; is_user_skill: boolean | null; body: string | null }>(`
    SELECT DISTINCT ON (si.skill_name) si.skill_name, si.skill_base_dir, si.is_user_skill, b.text AS body
    FROM claude.skill_invocations si LEFT JOIN claude.messages b ON b.event_id = si.skill_body_event_id
    WHERE si.session_id = $1 AND NOT si.is_inherited ORDER BY si.skill_name, si.invoked_at`, [sessionId])

  const render = (l: Line): string => {
    const tag = `[e${l.id}]`
    switch (l.kind) {
      case "prompt": return `${tag} USER: ${cap(l.text, 3000)}`
      case "slash_command": {
        const name = l.text?.match(/<command-name>([^<]*)<\/command-name>/)?.[1] ?? ""
        const args = l.text?.match(/<command-args>([\s\S]*?)<\/command-args>/)?.[1] ?? ""
        return l.skill_name ? `${tag} SKILL ${l.skill_name} loaded by the user typing ${name} ${cap(args, 500)}` : `${tag} USER ran ${name} ${cap(args, 300)}`
      }
      case "command_output": return `${tag} COMMAND OUTPUT: ${cap(l.text?.replace(/<\/?local-command-[a-z]+>/g, ""), 400)}`
      case "assistant_text": return `${tag} CLAUDE: ${cap(l.text, 1500)}`
      case "assistant_error": return `${tag} API ERROR: ${cap(l.text, 200)}`
      case "compact_summary": return `${tag} [context was compacted here]`
      case "assistant_tool_use":
        if (l.tool_name === "Skill") return `${tag} SKILL ${l.skill_name ?? l.summary} loaded by Claude${l.skill_args ? ` (args: ${cap(l.skill_args, 400)})` : ""}`
        return `${tag} TOOL ${l.tool_name} FAILED: ${cap(l.summary, 150)}${l.result_text ? ` -> ${cap(l.result_text, 300)}` : ""}`
      default: return `${tag} ${cap(l.text, 300)}`
    }
  }

  // Successful tool calls are left out (verbose, rarely evidence); a run of them becomes one count line.
  // Failed calls stay: they are what shows a skill step breaking.
  const out: string[] = []
  let run: string[] = []
  const flush = () => {
    if (!run.length) return
    const counts = new Map<string, number>()
    run.forEach((t) => counts.set(t, (counts.get(t) ?? 0) + 1))
    out.push(`   … ran ${run.length} tool${run.length > 1 ? "s" : ""} (${[...counts].map(([t, c]) => (c > 1 ? `${t} ×${c}` : t)).join(", ")})`)
    run = []
  }
  for (const l of lines) {
    if (l.kind === "assistant_tool_use" && l.tool_name !== "Skill" && l.status !== "error") run.push(l.tool_name ?? "tool")
    else { flush(); out.push(render(l)) }
  }
  flush()
  let text = out.join("\n")
  if (text.length > MAX_TRANSCRIPT_CHARS) {
    const half = MAX_TRANSCRIPT_CHARS / 2
    text = `${text.slice(0, half)}\n   … [${text.length - MAX_TRANSCRIPT_CHARS} chars of the middle omitted] …\n${text.slice(-half)}`
  }
  const rendered = [text]

  const skillDocs = skills.map((sk) => {
    const { text, source } = skillText(sk.skill_base_dir, sk.body)
    return `<skill name="${sk.skill_name}" kind="${sk.is_user_skill ? "the user's own skill" : "plugin or built-in"}" source="${source}">\n${cap(text, 15000)}\n</skill>`
  })

  const prompt = [
    `Session: ${s.title}`,
    `Project: ${s.project}${s.cwd ? ` (${s.cwd})` : ""}`,
    `When: ${s.started_at?.toISOString()} to ${s.ended_at?.toISOString()}`,
    skillDocs.length ? `\nSkills used in this session:\n${skillDocs.join("\n\n")}` : "\nNo skills were loaded in this session. Report workflows only.",
    `\nTranscript:\n${rendered.join("\n")}`,
  ].join("\n")
  return { prompt, skills }
}

// "API Error: ... safeguards flagged this message ... Details: `[cyber]`" -> "cyber"; null for other failures.
function safeguardReason(e: unknown) {
  const msg = String((e as Error)?.message ?? e)
  if (!/safeguards flagged|usage polic/i.test(msg)) return null
  return msg.match(/Details: `\[([a-z_-]+)\]`/i)?.[1] ?? "safeguards"
}

async function analyzeSession(sessionId: string, runId: number) {
  const { prompt } = await buildSessionPrompt(sessionId)
  const callId = await startCall(runId, "session", sessionId, prompt.length)
  let result: ClaudeResult<SessionOut>
  try {
    result = await askClaude<SessionOut>(SESSION_SYSTEM, prompt, SESSION_SCHEMA, callId)
  } catch (e) {
    await failCall(callId, e)
    const reason = safeguardReason(e)
    // Retrying a refusal costs the same and gets the same answer; mark it done so batch runs skip it.
    if (reason) await q(`UPDATE claude.sessions SET is_analyzed = true, analyzed_at = now(), analysis_blocked = $2 WHERE session_id = $1`, [sessionId, reason])
    throw e
  }
  const { output, cost, ms } = result

  const validIds = new Set((await q<{ id: string }>(`SELECT event_id::text AS id FROM claude.messages WHERE session_id = $1`, [sessionId])).map((r) => r.id))
  const invocations = await q<{ id: string; event_id: string; skill_name: string }>(`
    SELECT si.skill_invocation_id::text AS id, coalesce(c.call_event_id, si.slash_command_event_id)::text AS event_id, si.skill_name
    FROM claude.skill_invocations si LEFT JOIN claude.tool_calls c USING (tool_call_id) WHERE si.session_id = $1`, [sessionId])
  const eventOrNull = (n: number | null) => (n != null && validIds.has(String(n)) ? n : null)
  const invocationFor = (f: SessionOut["skill_findings"][number]) =>
    invocations.find((i) => i.event_id === String(f.invocation_event_id))?.id ?? invocations.find((i) => i.skill_name === f.skill_name)?.id ?? null

  const client = await db.connect()
  try {
    await client.query("BEGIN")
    await client.query(`
      INSERT INTO claude.session_analyses (session_id, run_id, model, summary, workflows, input_chars, cost_usd, duration_ms, raw, analyzed_at)
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, now())
      ON CONFLICT (session_id) DO UPDATE SET run_id = EXCLUDED.run_id, model = EXCLUDED.model, summary = EXCLUDED.summary,
        workflows = EXCLUDED.workflows, input_chars = EXCLUDED.input_chars, cost_usd = EXCLUDED.cost_usd,
        duration_ms = EXCLUDED.duration_ms, raw = EXCLUDED.raw, analyzed_at = now()`,
      [sessionId, runId, MODEL, output.summary, JSON.stringify(output.workflows), prompt.length, cost, ms, JSON.stringify(output)])
    // Re-analysis replaces open findings; accepted/dismissed ones are your decisions and stay.
    await client.query(`DELETE FROM claude.skill_findings WHERE session_id = $1 AND status = 'open'`, [sessionId])
    for (const f of output.skill_findings) {
      await client.query(`
        INSERT INTO claude.skill_findings (session_id, run_id, skill_name, skill_invocation_id, kind, title, detail, suggested_change, evidence_event_id, evidence_quote, confidence)
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
        [sessionId, runId, f.skill_name, invocationFor(f), FINDING_KINDS.includes(f.kind) ? f.kind : "other", f.title, f.detail, f.suggested_change, eventOrNull(f.evidence_event_id), f.evidence_quote, f.confidence])
    }
    await client.query(`UPDATE claude.sessions SET is_analyzed = true, analyzed_at = now(), analysis_blocked = NULL WHERE session_id = $1`, [sessionId])
    await finishCall(client, callId, result, { findings: output.skill_findings.length, workflows: output.workflows.length })
    await client.query(`UPDATE claude.analysis_runs SET sessions_done = sessions_done + 1, cost_usd = cost_usd + $2 WHERE run_id = $1`, [runId, cost])
    await client.query("COMMIT")
  } catch (e) {
    await client.query("ROLLBACK")
    await failCall(callId, e)
    throw e
  } finally {
    client.release()
  }
  return { findings: output.skill_findings.length, workflows: output.workflows.length, cost, chars: prompt.length }
}

// ---------------------------------------------------------------- pass 2: synthesis
const SYNTH_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["new_skills", "skill_updates"],
  properties: {
    new_skills: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["name", "title", "description", "rationale", "draft_skill_md", "evidence", "confidence"],
        properties: {
          name: { type: "string", description: "kebab-case skill name." },
          title: { type: "string" },
          description: { type: "string", description: "The SKILL.md description line: when Claude should use it." },
          rationale: { type: "string", description: "What repeats, how often, what it costs the user today." },
          draft_skill_md: { type: "string", description: "Complete draft SKILL.md with frontmatter." },
          evidence: {
            type: "array",
            items: { type: "object", additionalProperties: false, required: ["session_id", "note"], properties: { session_id: { type: "string" }, note: { type: "string" } } },
          },
          confidence: { type: "string", enum: ["low", "medium", "high"] },
        },
      },
    },
    skill_updates: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["skill_name", "title", "rationale", "changes", "finding_ids", "confidence"],
        properties: {
          skill_name: { type: "string" },
          title: { type: "string" },
          rationale: { type: "string" },
          changes: { type: "string", description: "Concrete SKILL.md edits, as markdown: where, and the text to add or replace." },
          finding_ids: { type: "array", items: { type: "integer" } },
          confidence: { type: "string", enum: ["low", "medium", "high"] },
        },
      },
    },
  },
} as const

const SYNTH_SYSTEM = `You maintain a developer's library of Claude Code skills (SKILL.md files Claude loads on demand).

You get: their current skills (name + description), the repeatable workflows found in their past sessions, and open findings about existing skills.

Produce:
1. new_skills: workflows that repeat across at least 2 different sessions and that no existing skill covers. Merge workflows that are the same procedure under different names. For each, write a complete draft SKILL.md (frontmatter with name and description, then concise steps with the real commands seen). Cite the sessions as evidence.
2. skill_updates: for each existing skill with findings, merge them into one concrete set of SKILL.md edits. Cite finding ids. Skip findings that are one-off or environmental.

Rules:
- Don't propose a new skill that an existing skill already covers; propose an update to that skill instead.
- Don't re-propose anything in the "already decided" list.
- Fewer, stronger proposals beat many weak ones. Empty arrays are fine.`

async function synthesize(runId: number) {
  const catalogue = userSkills().map((s) => `- ${s.name}: ${cap(s.description, 300)}`).join("\n")
  const workflows = await q<{ session_id: string; title: string; ended_at: Date; workflows: SessionOut["workflows"] }>(`
    SELECT a.session_id, coalesce(nullif(s.custom_title, ''), s.ai_title, 'Untitled') AS title, s.ended_at, a.workflows
    FROM claude.session_analyses a JOIN claude.sessions s USING (session_id)
    WHERE jsonb_array_length(a.workflows) > 0 ORDER BY s.ended_at`)
  const findings = await q<{ finding_id: string; skill_name: string; kind: string; title: string; suggested_change: string; confidence: string; session_id: string }>(`
    SELECT finding_id::text, skill_name, kind::text, title, suggested_change, confidence::text, session_id
    FROM claude.skill_findings WHERE status = 'open' ORDER BY skill_name, finding_id`)
  const decided = await q<{ kind: string; name: string; title: string; status: string }>(`
    SELECT kind::text, name, title, status::text FROM claude.skill_proposals WHERE status IN ('accepted', 'dismissed', 'applied')`)

  const skillsWithFindings = [...new Set(findings.map((f) => f.skill_name))]
  const onDisk = new Map(userSkills().map((s) => [s.name, s.body]))
  const prompt = [
    `Existing skills:\n${catalogue || "(none)"}`,
    `\nCurrent SKILL.md of skills that have findings:\n${skillsWithFindings.map((n) => `<skill name="${n}">\n${cap(onDisk.get(n) ?? "(not one of the user's skills on disk)", 12000)}\n</skill>`).join("\n\n") || "(none)"}`,
    `\nOpen findings:\n${findings.map((f) => `#${f.finding_id} [${f.skill_name}] ${f.kind}, ${f.confidence}: ${f.title} -> ${cap(f.suggested_change, 600)} (session ${f.session_id})`).join("\n") || "(none)"}`,
    `\nWorkflows per session:\n${workflows.map((w) => `## session ${w.session_id} "${w.title}" (${w.ended_at?.toISOString().slice(0, 10)})\n${w.workflows.map((f) => `- ${f.name}${f.covered_by_skill ? ` [covered by ${f.covered_by_skill}]` : ""}: ${cap(f.description, 300)}\n  steps: ${cap(f.steps.join(" → "), 600)}\n  asked as: ${cap(f.trigger_phrases.join(" | "), 300)}`).join("\n")}`).join("\n\n")}`,
    `\nAlready decided (don't re-propose):\n${decided.map((d) => `- ${d.kind} ${d.name} "${d.title}": ${d.status}`).join("\n") || "(none)"}`,
  ].join("\n")

  type SynthOut = {
    new_skills: { name: string; title: string; description: string; rationale: string; draft_skill_md: string; evidence: { session_id: string; note: string }[]; confidence: string }[]
    skill_updates: { skill_name: string; title: string; rationale: string; changes: string; finding_ids: number[]; confidence: string }[]
  }
  const callId = await startCall(runId, "synthesis", null, prompt.length)
  let result: ClaudeResult<SynthOut>
  try {
    result = await askClaude<SynthOut>(SYNTH_SYSTEM, prompt, SYNTH_SCHEMA, callId)
  } catch (e) {
    await failCall(callId, e)
    throw e
  }
  const { output, cost } = result
  const knownSessions = new Set(workflows.map((w) => w.session_id))
  const knownFindings = new Set(findings.map((f) => f.finding_id))

  const client = await db.connect()
  try {
    await client.query("BEGIN")
    await client.query(`UPDATE claude.skill_proposals SET status = 'superseded' WHERE status = 'open'`)
    let kept = 0
    for (const p of output.new_skills) {
      const evidence = p.evidence.filter((e) => knownSessions.has(e.session_id))
      const sessions = new Set(evidence.map((e) => e.session_id)).size
      if (sessions < 2) continue
      await client.query(`
        INSERT INTO claude.skill_proposals (run_id, kind, name, title, description, rationale, draft, occurrence_count, evidence, confidence,
                                            rebuilt_skill_md, rebuilt_summary, rebuilt_at)
        VALUES ($1, 'new_skill', $2, $3, $4, $5, $6, $7, $8, $9, $10, 'New skill from the draft.', now())`,
        [runId, p.name, p.title, p.description, p.rationale, p.draft_skill_md, sessions, JSON.stringify(evidence), p.confidence, p.draft_skill_md.trimEnd() + "\n"])
      kept++
    }
    const updateIds: string[] = []
    for (const u of output.skill_updates) {
      const ids = u.finding_ids.map(String).filter((id) => knownFindings.has(id))
      const sessions = [...new Set(findings.filter((f) => ids.includes(f.finding_id)).map((f) => f.session_id))]
      const { rows } = await client.query<{ proposal_id: string }>(`
        INSERT INTO claude.skill_proposals (run_id, kind, name, title, rationale, draft, occurrence_count, evidence, finding_ids, confidence)
        VALUES ($1, 'skill_update', $2, $3, $4, $5, $6, $7, $8, $9) RETURNING proposal_id::text`,
        [runId, u.skill_name, u.title, u.rationale, u.changes, sessions.length, JSON.stringify(sessions.map((s) => ({ session_id: s, note: "finding" }))), ids, u.confidence])
      updateIds.push(rows[0].proposal_id)
      kept++
    }
    await client.query(`UPDATE claude.analysis_runs SET cost_usd = cost_usd + $2 WHERE run_id = $1`, [runId, cost])
    await finishCall(client, callId, result, { proposals: kept })
    await client.query("COMMIT")
    return { newSkills: output.new_skills.length, updates: output.skill_updates.length, kept, cost, chars: prompt.length, updateIds }
  } catch (e) {
    await client.query("ROLLBACK")
    await failCall(callId, e)
    throw e
  } finally {
    client.release()
  }
}

// ---------------------------------------------------------------- rebuild: proposal -> full SKILL.md
const skillFile = (name: string) => path.join(homedir(), ".claude/skills", name, "SKILL.md")
const sha = (text: string) => createHash("sha256").update(text).digest("hex")

const REBUILD_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["skill_md", "summary"],
  properties: {
    skill_md: { type: "string", description: "The complete new SKILL.md, frontmatter included." },
    summary: { type: "string", description: "What the new file adds or changes and where, for a reader skimming a list: start with the change (\"Adds a ... rule to Process step 3; rewords ...\"), never with yourself. Mention any requested change skipped because the file already covers it." },
  },
}
const REBUILD_SYSTEM = `You edit one Claude Code skill file (SKILL.md). Apply the requested changes and return the complete new file.
- Keep the YAML frontmatter. Change the description only when a change asks for it.
- Leave every line the changes don't touch exactly as it is: wording, order, headings, whitespace.
- Put each change where it belongs in the existing structure. No changelog, no notes about the edit, no "updated" markers.
- Match the file's voice and formatting. Add a section only when a change asks for one.
- If the file already covers a change, skip it and say so in the summary.`

async function rebuild(proposalId: string, runId: number) {
  const [p] = await q<{ kind: string; name: string; title: string; rationale: string | null; draft: string | null; finding_ids: string[] }>(`
    SELECT kind::text, name, title, rationale, draft, finding_ids::text[] FROM claude.skill_proposals WHERE proposal_id = $1`, [proposalId])
  if (!p) throw new Error(`Proposal ${proposalId} not found.`)
  if (p.kind === "new_skill") {
    if (!p.draft?.trim()) throw new Error("This proposal has no draft SKILL.md.")
    await q(`UPDATE claude.skill_proposals SET rebuilt_skill_md = $2, rebuilt_base_sha = NULL, rebuilt_base_md = NULL, rebuilt_summary = 'New skill from the draft.', rebuilt_at = now() WHERE proposal_id = $1`, [proposalId, p.draft.trimEnd() + "\n"])
    return { cost: 0 }
  }
  const file = skillFile(p.name)
  if (!existsSync(file)) throw new Error(`${p.name} is not one of your skills on disk (${file}).`)
  const current = readFileSync(file, "utf8")
  const findings = await q<{ finding_id: string; title: string; suggested_change: string | null }>(`
    SELECT finding_id::text, title, suggested_change FROM claude.skill_findings WHERE finding_id = ANY($1::bigint[])`, [p.finding_ids])
  const prompt = [
    `<current_skill_md path="${file}">\n${current}\n</current_skill_md>`,
    `\nChange: ${p.title}${p.rationale ? `\nWhy: ${p.rationale}` : ""}\n\nEdits to make:\n${p.draft ?? ""}`,
    findings.length ? `\nThe findings behind it, for context:\n${findings.map((f) => `- #${f.finding_id} ${f.title}${f.suggested_change ? ` -> ${cap(f.suggested_change, 600)}` : ""}`).join("\n")}` : "",
  ].join("\n")
  const callId = await startCall(runId, "rebuild", null, prompt.length)
  let result: ClaudeResult<{ skill_md: string; summary: string }>
  try {
    result = await askClaude<{ skill_md: string; summary: string }>(REBUILD_SYSTEM, prompt, REBUILD_SCHEMA, callId)
    const out = result.output.skill_md.trim()
    if (out.length < current.trim().length * 0.5) throw new Error(`Rebuilt file is ${out.length} chars against ${current.length} today; refusing a file that lost half its content.`)
    if (current.startsWith("---") && !out.startsWith("---")) throw new Error("Rebuilt file lost its frontmatter.")
  } catch (e) {
    await failCall(callId, e)
    throw e
  }
  await q(`UPDATE claude.skill_proposals SET rebuilt_skill_md = $2, rebuilt_base_sha = $3, rebuilt_summary = $4, rebuilt_base_md = $5, rebuilt_at = now() WHERE proposal_id = $1`,
    [proposalId, result.output.skill_md.trimEnd() + "\n", sha(current), result.output.summary, current])
  await q(`UPDATE claude.analysis_runs SET cost_usd = cost_usd + $2 WHERE run_id = $1`, [runId, result.cost])
  await finishCall(db, callId, result, {})
  return { cost: result.cost }
}

// Every update proposal gets its full SKILL.md up front so the UI can show a diff the moment it's opened.
async function rebuildMany(ids: string[], runId: number) {
  let next = 0
  const worker = async () => {
    while (next < ids.length) {
      const id = ids[next++]
      try {
        const { cost } = await rebuild(id, runId)
        console.log(`✓ rebuilt proposal ${id}, $${cost.toFixed(3)}`)
      } catch (e) {
        console.error(`✗ rebuild of proposal ${id}: ${(e as Error).message.slice(0, 300)}`)
      }
    }
  }
  await Promise.all([worker(), worker()])
}

// ---------------------------------------------------------------- CLI
// ---------------------------------------------------------------- tool design (Tools page)
const TOOL_SCHEMA = {
  type: "object",
  required: ["name", "kind", "summary", "why", "existing_skill", "usage", "params", "covers", "failure_handling", "not_covered", "files"],
  properties: {
    name: { type: "string", description: "kebab-case name for the script or skill." },
    kind: { type: "string", enum: ["script", "skill", "skill_with_script"] },
    summary: { type: "string", description: "One sentence: what it does." },
    why: { type: "string", description: "Two or three sentences: the repeated work and failures it removes, citing counts from the calls." },
    existing_skill: { type: ["string", "null"], description: "Name of one of the user's skills this belongs in, if extending it beats a new one." },
    usage: { type: "string", description: "One-line invocation syntax." },
    params: { type: "array", items: { type: "object", required: ["name", "description", "required", "example"], properties: {
      name: { type: "string" }, description: { type: "string" }, required: { type: "boolean" }, example: { type: "string" } } } },
    covers: { type: "array", description: "For up to 8 of the sampled calls: the call id and the equivalent invocation of the new tool.", items: { type: "object", required: ["call", "invocation"], properties: {
      call: { type: "integer" }, invocation: { type: "string" } } } },
    failure_handling: { type: "array", items: { type: "object", required: ["failure", "handling"], properties: {
      failure: { type: "string", description: "A failure seen in the calls, with its count." }, handling: { type: "string" } } } },
    not_covered: { type: "string", description: "Variations in the calls the tool deliberately leaves out, and why." },
    files: { type: "array", items: { type: "object", required: ["path", "content"], properties: {
      path: { type: "string", description: "Relative to ~/.claude/skills/<name>/ for skills, or a bin/ path for scripts." }, content: { type: "string" } } } },
  },
}

const TOOL_SYSTEM = `You design small tools for one developer, from the shell commands an AI coding agent (Claude Code) kept writing by hand.
You get every sampled call of one command pattern: the command, whether it failed, and the start of its output.
Design ONE tool that replaces the repeated work in a structured way:
- script: a bash or python3 (stdlib only) script with flags, for mechanical sequences.
- skill: a Claude Code SKILL.md (frontmatter with name and a description that says when to use it) when the value is in instructions and judgment.
- skill_with_script: a SKILL.md that tells Claude when and how to call a bundled script. Prefer this when both apply.
Rules:
- Parameterise what varies between calls (project paths, ids, hosts, namespaces); keep sensible defaults for values that never vary.
- Handle every failure mode that appears in the calls (retries, waits, clearer errors, guards). Say how in failure_handling.
- Never copy secrets or tokens into files. Read credentials from the environment variable names the calls already use.
- If one of the user's existing skills is the natural home, set existing_skill and write the files as an addition to it.
- Keep it short and working. No placeholder code.`

async function designTool(pattern: string, runId: number) {
  const all = await q<{ call_event_id: string; session_id: string; title: string; cmd: string; is_error: boolean | null; result: string | null; at: Date | null }>(`
    SELECT c.call_event_id::text, c.session_id, coalesce(nullif(s.custom_title, ''), s.ai_title, left(s.last_prompt, 60), '') AS title,
           c.input->>'command' AS cmd, c.is_error, left(c.result_text, 600) AS result, c.called_at AS at
    FROM claude.tool_calls c JOIN claude.sessions s USING (session_id)
    WHERE c.tool_name = 'Bash' AND NOT c.is_inherited ORDER BY c.called_at DESC NULLS LAST`)
  const calls = all.filter((c) => c.cmd && bashSignature(c.cmd) === pattern)
  if (!calls.length) throw new Error(`No Bash calls match the pattern "${pattern}".`)
  const sample = sampleForTool(calls)

  const skills = userSkills().map((k) => `- ${k.name}: ${k.description}`).join("\n")
  const lines = sample.map((c, i) => [
    `### call ${i + 1}${c.is_error ? " (FAILED)" : ""} · conversation "${cap(c.title, 60)}"`,
    "```sh", cap(c.cmd, 1500), "```",
    c.result ? `output: ${cap(c.result.replace(/\s+/g, " "), c.is_error ? 500 : 200)}` : "",
  ].filter(Boolean).join("\n"))
  const failed = calls.filter((c) => c.is_error).length
  const prompt = [
    `Pattern: \`${pattern}\``,
    `${calls.length} calls in ${new Set(calls.map((c) => c.session_id)).size} conversations, ${failed} failed. ${sample.length} sampled below (all failures first).`,
    `\nThe user's existing skills:\n${skills || "(none)"}`,
    `\n${lines.join("\n\n")}`,
  ].join("\n")

  const callId = await startCall(runId, "tool", null, prompt.length)
  let result: ClaudeResult<Record<string, unknown> & { name: string; kind: string; summary: string }>
  try {
    result = await askClaude(TOOL_SYSTEM, prompt, TOOL_SCHEMA, callId)
  } catch (e) {
    await failCall(callId, e)
    throw e
  }
  await finishCall(db, callId, result, { proposals: 1 })
  const o = result.output
  const [{ proposal_id }] = await q<{ proposal_id: string }>(`
    INSERT INTO claude.tool_proposals (run_id, pattern, calls_seen, calls_sent, name, kind, summary, spec, cost_usd)
    VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING proposal_id::text`,
    [runId, pattern, calls.length, sample.length, o.name, o.kind, o.summary, JSON.stringify({ ...o, sample: sample.map((c) => ({ event_id: c.call_event_id, session_id: c.session_id })) }), result.cost])
  await q(`UPDATE claude.analysis_runs SET cost_usd = cost_usd + $2 WHERE run_id = $1`, [runId, result.cost])
  return { proposal_id, cost: result.cost, chars: prompt.length }
}

async function markStopped(runId: number) {
  const reason = stopReason ?? softStopReason
  await q(`UPDATE claude.analysis_runs SET status = 'stopped', finished_at = clock_timestamp(), stop_reason = coalesce($2, stop_reason, 'Stopped.') WHERE run_id = $1`, [runId, reason])
  console.log(`stopped: ${reason ?? "before the stop time"}`)
}

async function main() {
  const [cmd = "sessions", ...rest] = process.argv.slice(2)
  const [saved] = await q<{ value: unknown }>(`SELECT value FROM claude.settings WHERE key = 'app'`).catch(() => [])
  SETTINGS = normalise(saved?.value)
  if (!process.env.ANALYSIS_MODEL) MODEL = SETTINGS.model
  const flag = (name: string) => { const i = rest.indexOf(`--${name}`); return i >= 0 ? rest[i + 1] : undefined }
  const has = (name: string) => rest.includes(`--${name}`)

  if (cmd === "limits") {
    const { rateLimit, cost } = await probeRateLimits()
    for (const [name, v] of Object.entries(rateLimit.unifiedWindows ?? {})) {
      console.log(`${name}: ${Math.round((v.utilization ?? 0) * 100)}% used, resets ${v.resetsAt ? new Date(v.resetsAt * 1000).toLocaleString("en-IN") : "?"} (${v.status})`)
    }
    console.log(`probe cost $${cost.toFixed(4)}`)
    await db.end()
    return
  }

  // Several tool designs picked on the Tools page: one run per pattern (created by the API), done one after another.
  if (cmd === "tools") {
    const ids = (flag("runs") ?? "").split(",").filter((x) => /^\d+$/.test(x)).map(Number)
    try {
      for (let i = 0; i < ids.length; i++) {
        const runId = ids[i]
        const [r] = await q<{ subject: string | null }>(`SELECT subject FROM claude.analysis_runs WHERE run_id = $1 AND status = 'running'`, [runId])
        if (!r?.subject) continue
        const [u] = await q<{ five: number | null; seven: number | null }>(`
          SELECT CASE WHEN five_hour_resets_at > now() THEN five_hour_utilization::float END AS five,
                 CASE WHEN seven_day_resets_at > now() THEN seven_day_utilization::float END AS seven
          FROM claude.rate_limit_snapshots ORDER BY captured_at DESC LIMIT 1`)
        const deadline = await currentResetDeadline()
        const limit = (u ? usageStopReason(SETTINGS, u.five, u.seven) : null) ?? (deadline && Date.now() + 5 * 60_000 >= deadline.at.getTime() ? deadline.reason : null)
        if (limit) {
          await q(`UPDATE claude.analysis_runs SET status = 'stopped', finished_at = clock_timestamp(), stop_reason = $2 WHERE run_id = ANY($1::bigint[]) AND status = 'running'`, [ids.slice(i), limit])
          console.log(limit)
          break
        }
        await q(`UPDATE claude.analysis_runs SET model = $2, started_at = clock_timestamp() WHERE run_id = $1`, [runId, MODEL])
        try {
          const d = await designTool(r.subject, runId)
          console.log(`tool proposal ${d.proposal_id} for "${r.subject}", $${d.cost.toFixed(3)}`)
          await q(`UPDATE claude.analysis_runs SET status = 'success', finished_at = clock_timestamp() WHERE run_id = $1`, [runId])
        } catch (e) {
          await q(`UPDATE claude.analysis_runs SET status = 'failed', finished_at = clock_timestamp(), error = $2 WHERE run_id = $1`, [runId, (e as Error).message.slice(0, 4000)])
          console.error(`✗ ${r.subject}: ${(e as Error).message.slice(0, 300)}`)
        }
      }
    } finally {
      await db.end()
    }
    return
  }

  // Tool design: one call, its own table, so it skips the analysis lock like rebuild.
  if (cmd === "tool") {
    const pattern = flag("pattern")
    if (!pattern) throw new Error("tool needs --pattern <bash pattern>")
    const given = flag("run")
    const [{ run_id: runId }] = given
      ? await q<{ run_id: number }>(`UPDATE claude.analysis_runs SET model = $2 WHERE run_id = $1 RETURNING run_id::int`, [given, MODEL])
      : await q<{ run_id: number }>(`INSERT INTO claude.analysis_runs (kind, model) VALUES ('tool', $1) RETURNING run_id::int`, [MODEL])
    try {
      const r = await designTool(pattern, runId)
      console.log(`tool proposal ${r.proposal_id} for "${pattern}", ${Math.round(r.chars / 1000)}k chars, $${r.cost.toFixed(3)}`)
      await q(`UPDATE claude.analysis_runs SET status = 'success', finished_at = clock_timestamp() WHERE run_id = $1`, [runId])
    } catch (e) {
      await q(`UPDATE claude.analysis_runs SET status = 'failed', finished_at = clock_timestamp(), error = $2 WHERE run_id = $1`, [runId, (e as Error).message.slice(0, 4000)])
      throw e
    } finally {
      await db.end()
    }
    return
  }

  // Not under the analysis lock: one small call that only touches its own proposal.
  if (cmd === "rebuild") {
    const id = flag("proposal")
    if (!has("pending") && (!id || !/^\d+$/.test(id))) throw new Error("rebuild needs --proposal <id> or --pending")
    const [{ run_id: runId }] = await q<{ run_id: number }>(`INSERT INTO claude.analysis_runs (kind, model) VALUES ('rebuild', $1) RETURNING run_id::int`, [MODEL])
    try {
      if (has("pending")) {
        const ids = (await q<{ proposal_id: string }>(`
          SELECT proposal_id::text FROM claude.skill_proposals WHERE status IN ('open', 'accepted') AND rebuilt_skill_md IS NULL ORDER BY proposal_id`)).map((r) => r.proposal_id)
        console.log(`${ids.length} proposal(s) without a diff`)
        await rebuildMany(ids, runId)
      } else {
        const { cost } = await rebuild(id!, runId)
        console.log(`rebuilt proposal ${id}, $${cost.toFixed(3)}`)
      }
      await q(`UPDATE claude.analysis_runs SET status = 'success', finished_at = clock_timestamp() WHERE run_id = $1`, [runId])
    } catch (e) {
      await q(`UPDATE claude.analysis_runs SET status = 'failed', finished_at = clock_timestamp(), error = $2 WHERE run_id = $1`, [runId, (e as Error).message.slice(0, 4000)])
      throw e
    } finally {
      await db.end()
    }
    return
  }

  const lock = await db.connect()
  const [{ ok }] = (await lock.query(`SELECT pg_try_advisory_lock($1) AS ok`, [LOCK_KEY])).rows
  // --run <id>: the UI created the run row so it can show the run page right away; this process fills it in.
  const givenRun = flag("run")
  if (!ok) {
    console.error("Another analysis is already running.")
    if (givenRun) await q(`UPDATE claude.analysis_runs SET status = 'failed', finished_at = now(), error = 'Another analysis was already running. Try again when it finishes.' WHERE run_id = $1`, [givenRun])
    process.exit(75)
  }

  const kind = cmd === "synthesize" ? "synthesis" : "session"
  const [{ run_id: runId }] = givenRun
    ? await q<{ run_id: number }>(`UPDATE claude.analysis_runs SET model = $2 WHERE run_id = $1 RETURNING run_id::int`, [givenRun, MODEL])
    : await q<{ run_id: number }>(`INSERT INTO claude.analysis_runs (kind, model) VALUES ($1, $2) RETURNING run_id::int`, [kind, MODEL])
  console.log(`analysis run ${runId} (${kind}, ${MODEL})`)
  // --stop-at <iso>: only use what's left of the current usage window (from "Stop before the limit resets").
  const stopAtFlag = flag("stop-at")
  if (stopAtFlag && !Number.isNaN(Date.parse(stopAtFlag))) {
    const at = new Date(stopAtFlag)
    await q(`UPDATE claude.analysis_runs SET stop_at = $2, stop_reason = $3 WHERE run_id = $1`,
      [runId, at, `Stopped before the 5-hour usage limit reset at ${at.toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" })}.`])
  }
  // Usage limits guard batches; a single conversation you asked for runs regardless.
  const watch = watchStop(runId, !flag("session"))
  await watch.ready
  let stopped = false
  try {
    if (watch.noNewWork()) {
      stopped = true
    } else if (kind === "synthesis") {
      const r = await synthesize(runId)
      console.log(`proposed ${r.newSkills} new skills and ${r.updates} skill updates (${r.kept} stored), $${r.cost.toFixed(3)}, prompt ${r.chars} chars`)
      if (watch.noNewWork()) stopped = true
      else await rebuildMany(r.updateIds, runId)
    } else {
      const only = flag("session")
      // --sessions a,b,c: conversations picked on the Conversations page, analysed whatever their state.
      const picked = (flag("sessions") ?? "").split(",").filter((id) => /^[0-9a-f-]{36}$/i.test(id))
      const limit = Number(flag("limit") ?? 1000)
      const concurrency = Number(flag("concurrency") ?? SETTINGS.concurrency)
      // Idle for 30 min = finished. Conversations with skills go first; re-analyse when new messages arrived.
      const todo = only ? [{ session_id: only }] : picked.length ? picked.map((session_id) => ({ session_id })) : await q<{ session_id: string }>(`
        SELECT s.session_id FROM claude.sessions s
        WHERE s.ended_at < now() - interval '30 minutes'
          AND EXISTS (SELECT 1 FROM claude.messages m WHERE m.session_id = s.session_id AND m.kind = 'prompt' AND NOT m.is_inherited)
          AND ($1 OR (s.analysis_blocked IS NULL AND (NOT s.is_analyzed OR s.ended_at > s.analyzed_at)))
        ORDER BY EXISTS (SELECT 1 FROM claude.skill_invocations si WHERE si.session_id = s.session_id AND NOT si.is_inherited) DESC, s.ended_at DESC
        LIMIT $2`, [has("force"), limit])
      console.log(`${todo.length} conversation(s) to analyse`)
      await q(`UPDATE claude.analysis_runs SET sessions_total = $2 WHERE run_id = $1`, [runId, todo.length])
      if (has("dry-run")) {
        let total = 0
        for (const { session_id } of todo) {
          const { prompt } = await buildSessionPrompt(session_id)
          total += prompt.length
          if (has("show")) console.log(prompt)
          console.log(`${session_id}  ${Math.round(prompt.length / 1000)}k chars`)
        }
        console.log(`total ${Math.round(total / 1000)}k chars (~${Math.round(total / 4000)}k input tokens) across ${todo.length} conversations; nothing sent to Claude`)
        await q(`DELETE FROM claude.analysis_runs WHERE run_id = $1`, [runId])
        return
      }
      let next = 0
      const worker = async () => {
        while (next < todo.length && !watch.noNewWork()) {
          const { session_id } = todo[next++]
          try {
            const r = await analyzeSession(session_id, runId)
            console.log(`✓ ${session_id}  ${r.findings} findings, ${r.workflows} workflows, ${Math.round(r.chars / 1000)}k chars, $${r.cost.toFixed(3)}`)
          } catch (e) {
            // A call killed by a stop isn't a failure: the conversation just stays pending.
            if (!stopReason) await q(`UPDATE claude.analysis_runs SET sessions_failed = sessions_failed + 1 WHERE run_id = $1`, [runId])
            console.error(`✗ ${session_id}  ${stopReason ?? (e as Error).message.slice(0, 300)}`)
          }
        }
      }
      await Promise.all(Array.from({ length: Math.max(1, concurrency) }, worker))
      if (next < todo.length || stopReason) stopped = true
    }
    if (stopped) await markStopped(runId)
    else await q(`UPDATE claude.analysis_runs SET status = 'success', finished_at = clock_timestamp() WHERE run_id = $1`, [runId])
  } catch (e) {
    if (stopReason) { await markStopped(runId); stopped = true }
    else {
      await q(`UPDATE claude.analysis_runs SET status = 'failed', finished_at = clock_timestamp(), error = $2 WHERE run_id = $1`, [runId, (e as Error).message.slice(0, 4000)])
      throw e
    }
  } finally {
    watch.stop()
    // Exit 3 on a stop, so "sessions && synthesize" doesn't start a synthesis in the new window.
    if (stopped) process.exitCode = 3
    const [r] = await q<{ cost_usd: string; sessions_done: number; sessions_failed: number }>(`SELECT cost_usd, sessions_done, sessions_failed FROM claude.analysis_runs WHERE run_id = $1`, [runId])
    if (r) console.log(`done: ${r.sessions_done} ok, ${r.sessions_failed} failed, $${Number(r.cost_usd).toFixed(3)} total`)
    lock.release()
    await db.end()
  }
}

main().catch((e) => { console.error(e); process.exit(1) })

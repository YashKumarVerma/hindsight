import { cacheLife } from "next/cache"
import { qCached } from "./db"
import { BUILTIN_OVERLAP, bashSignature, errorSignature } from "./tool-signature"

export type Example = { session_id: string; event_id: string; at: Date | null; text: string; failed: boolean; title: string }
export type ToolRow = { name: string; kind: string; server: string | null; calls: number; errors: number; sessions: number; last: Date | null; daily: number[] }
export type PatternRow = { sig: string; calls: number; errors: number; sessions: number; projects: string[]; last: Date | null; overlap: string | null; examples: Example[] }
export type ErrorRow = { tool: string; sig: string; count: number; sessions: number; last: Date | null; examples: Example[] }
export type Candidate = PatternRow & { score: number; why: string[] }
export type ToolUsage = {
  totals: { calls: number; errors: number; sessions: number; bash: number; overlap: number; patterns: number }
  tools: ToolRow[]; patterns: PatternRow[]; errors: ErrorRow[]; candidates: Candidate[]
}

const DAYS = 30
// Plain shell plumbing: frequent but not something to build a tool for.
const PLUMBING = new Set(["cp", "mv", "rm", "which", "wc", "awk", "touch", "chmod", "du", "lsof", "head", "tail", "git stash", "ln", "date", "pwd", "kill", "pkill", "open", "diff", "env", "true", "test", "realpath", "basename", "dirname", "(setup only)",
  "python3 -c", "python -c", "node -c", "python3 (inline script)", "node (inline script)", "bash (inline script)", "git status", "git add", "git diff", "git log", "git show", "git checkout", "git branch", "git fetch", "git commit", "git ls-tree", "git rev-parse", "jq", "xargs", "tee"])

type Raw = { tool_name: string; kind: string; mcp_server: string | null; cmd: string | null; is_error: boolean | null; err: string | null; session_id: string; event_id: string; at: Date | null; project: string; title: string }

function push(list: Example[], ex: Example, n = 3) {
  // Keep the newest few, and at least one failure when there is one.
  list.push(ex)
  list.sort((a, b) => Number(b.failed) - Number(a.failed) || (b.at?.getTime() ?? 0) - (a.at?.getTime() ?? 0))
  if (list.length > n) list.length = n
}

// One pass over every tool call (about 13k rows): cheap enough to recompute, cached a minute like the Dashboard.
export async function getToolUsage(): Promise<ToolUsage> {
  "use cache"
  cacheLife("minutes")
  const rows = await qCached<Raw>(`
    SELECT c.tool_name, t.kind::text, t.mcp_server, CASE WHEN c.tool_name = 'Bash' THEN left(c.input->>'command', 4000) END AS cmd,
           c.is_error, CASE WHEN c.is_error THEN left(c.result_text, 800) END AS err, c.session_id, c.call_event_id::text AS event_id, c.called_at AS at,
           regexp_replace(coalesce(p.cwd, p.dir_name), '^.*/', '') AS project,
           coalesce(nullif(s.custom_title, ''), s.ai_title, nullif(left(s.last_prompt, 80), ''), left(s.session_id::text, 8)) AS title
    FROM claude.tool_calls c JOIN claude.tools t USING (tool_name) JOIN claude.sessions s ON s.session_id = c.session_id JOIN claude.projects p ON p.project_id = s.project_id
    WHERE NOT c.is_inherited`)

  const today = new Date(); today.setHours(0, 0, 0, 0)
  const day0 = today.getTime() - (DAYS - 1) * 86_400_000
  const tools = new Map<string, ToolRow & { s: Set<string> }>()
  const patterns = new Map<string, PatternRow & { s: Set<string>; p: Map<string, number> }>()
  const errors = new Map<string, ErrorRow & { s: Set<string> }>()
  const sessions = new Set<string>()
  const later = (a: Date | null, b: Date | null) => (!a ? b : !b ? a : a > b ? a : b)

  for (const r of rows) {
    sessions.add(r.session_id)
    const failed = !!r.is_error
    const tl = tools.get(r.tool_name) ?? { name: r.tool_name, kind: r.kind, server: r.mcp_server, calls: 0, errors: 0, sessions: 0, last: null, daily: Array(DAYS).fill(0), s: new Set<string>() }
    tl.calls++; if (failed) tl.errors++; tl.s.add(r.session_id); tl.last = later(tl.last, r.at)
    const d = r.at ? Math.floor((r.at.getTime() - day0) / 86_400_000) : -1
    if (d >= 0 && d < DAYS) tl.daily[d]++
    tools.set(r.tool_name, tl)

    const ex = (text: string): Example => ({ session_id: r.session_id, event_id: r.event_id, at: r.at, text: text.replace(/\s+/g, " ").slice(0, 160), failed, title: r.title })
    if (r.tool_name === "Bash" && r.cmd) {
      const sig = bashSignature(r.cmd)
      const pt = patterns.get(sig) ?? { sig, calls: 0, errors: 0, sessions: 0, projects: [], last: null, overlap: BUILTIN_OVERLAP[sig] ?? null, examples: [], s: new Set<string>(), p: new Map<string, number>() }
      pt.calls++; if (failed) pt.errors++; pt.s.add(r.session_id); pt.last = later(pt.last, r.at); pt.p.set(r.project, (pt.p.get(r.project) ?? 0) + 1)
      push(pt.examples, ex(r.cmd))
      patterns.set(sig, pt)
    }
    if (failed) {
      const sig = errorSignature(r.err)
      const key = `${r.tool_name}\u0000${sig}`
      const er = errors.get(key) ?? { tool: r.tool_name, sig, count: 0, sessions: 0, last: null, examples: [], s: new Set<string>() }
      er.count++; er.s.add(r.session_id); er.last = later(er.last, r.at)
      push(er.examples, ex(r.cmd ? `${r.cmd}  →  ${r.err ?? ""}` : r.err ?? ""))
      errors.set(key, er)
    }
  }

  const toolRows = [...tools.values()].map(({ s, ...t }) => ({ ...t, sessions: s.size })).sort((a, b) => b.calls - a.calls)
  const patternRows = [...patterns.values()]
    .map(({ s, p, ...t }) => ({ ...t, sessions: s.size, projects: [...p].sort((a, b) => b[1] - a[1]).slice(0, 3).map(([k]) => k) }))
    .sort((a, b) => b.calls - a.calls)
  const errorRows = [...errors.values()].map(({ s, ...e }) => ({ ...e, sessions: s.size })).sort((a, b) => b.count - a.count)

  // Worth turning into a script, skill or MCP tool: used across many conversations, and more so when it keeps failing.
  const candidates = patternRows
    .filter((p) => !p.overlap && !PLUMBING.has(p.sig) && p.sessions >= 3)
    .map((p) => {
      const why = [`${p.calls} calls in ${p.sessions} conversations`]
      if (p.errors) why.push(`${p.errors} failed (${Math.round((p.errors / p.calls) * 100)}%)`)
      if (p.projects.length > 1) why.push(`across ${p.projects.join(", ")}`)
      return { ...p, why, score: p.sessions * Math.log2(1 + p.calls) * (1 + Math.min(1, (p.errors / p.calls) * 5)) }
    })
    .sort((a, b) => b.score - a.score)
    .slice(0, 15)

  const bash = tools.get("Bash")
  return {
    totals: {
      calls: rows.length, errors: toolRows.reduce((a, t) => a + t.errors, 0), sessions: sessions.size, bash: bash?.calls ?? 0,
      overlap: patternRows.filter((p) => p.overlap).reduce((a, p) => a + p.calls, 0), patterns: patternRows.length,
    },
    // The long tail of one-off commands would only bloat the page.
    tools: toolRows, patterns: patternRows.slice(0, 150), errors: errorRows.slice(0, 40), candidates,
  }
}

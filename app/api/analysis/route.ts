import { spawn } from "node:child_process"
import path from "node:path"
import { isUuid, q } from "@/lib/db"
import { getFiveHourReset } from "@/lib/queries"
import { getSettings } from "@/lib/settings"


// Runs the analyser in the background.
//   { action: "session", session_id } -> one conversation; returns run_id so the UI can open the run page
//   { action: "sessions" | "synthesize" | "all" } -> all pending conversations / proposals / both
export async function POST(req: Request) {
  const { action, session_id, session_ids, pattern, patterns, run_id, when } = (await req.json().catch(() => ({}))) as {
    action?: string; session_id?: string; session_ids?: string[]; pattern?: string; patterns?: string[]; run_id?: number; when?: string
  }
  const MODEL = process.env.ANALYSIS_MODEL ?? (await getSettings()).model
  if (!["session", "sessions", "synthesize", "all", "tool", "tools", "stop"].includes(action ?? "")) {
    return Response.json({ error: "action must be 'session', 'sessions', 'synthesize', 'all', 'tool', 'tools' or 'stop'." }, { status: 400 })
  }
  const analyser = path.join(process.cwd(), "scripts", "analyze.ts")
  // Argument arrays, no shell: ids and patterns come from the page.
  const spawnAnalyser = (args: string[]) => spawn(process.execPath, [analyser, ...args], { detached: true, stdio: "ignore", cwd: process.cwd() }).unref()

  // { action: "tools", patterns }: design several tools, one run each, done one after another by one process.
  if (action === "tools") {
    const list = [...new Set((patterns ?? []).filter((p) => typeof p === "string" && p.trim() && p.length <= 200))].slice(0, 20)
    if (!list.length) return Response.json({ error: "patterns must be a list of Bash patterns from the Tools page." }, { status: 400 })
    const runs = await q<{ run_id: number }>(`INSERT INTO claude.analysis_runs (kind, model, subject) SELECT 'tool', $1, unnest($2::text[]) RETURNING run_id::int`, [MODEL, list])
    spawnAnalyser(["tools", "--runs", runs.map((r) => r.run_id).join(",")])
    return Response.json({ run_ids: runs.map((r) => r.run_id) }, { status: 202 })
  }
  // { action: "stop", run_id, when: "now" | "reset" }: the analyser polls stop_at, starts nothing new 2 min before it and kills running calls 30 s before.
  if (action === "stop") {
    if (!Number.isInteger(run_id)) return Response.json({ error: "run_id must be a run number." }, { status: 400 })
    let at: Date, reason: string
    if (when === "reset") {
      const w = await getFiveHourReset()
      if (!w) return Response.json({ error: "No current usage window known. Check plan usage on the Analysis page first." }, { status: 409 })
      at = new Date(w.resets_at)
      reason = `Stopped before the 5-hour usage limit reset at ${at.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" })}.`
    } else {
      at = new Date()
      reason = "Stopped from the UI."
    }
    const rows = await q(`UPDATE claude.analysis_runs SET stop_at = $2, stop_reason = $3 WHERE run_id = $1 AND status = 'running' AND kind IN ('session', 'synthesis') RETURNING run_id`, [run_id, at, reason])
    if (!rows.length) return Response.json({ error: "That run isn't running." }, { status: 409 })
    return Response.json({ stop_at: at, reason })
  }
  // { action: "tool", pattern }: design a tool for one Bash pattern. Its own table and no lock, so it can run beside an analysis.
  if (action === "tool") {
    if (!pattern || pattern.length > 200) return Response.json({ error: "pattern is required (a Bash pattern from the Tools page)." }, { status: 400 })
    const [{ run_id }] = await q<{ run_id: number }>(`INSERT INTO claude.analysis_runs (kind, model, subject) VALUES ('tool', $1, $2) RETURNING run_id::int`, [MODEL, pattern])
    // Argument array, no shell: the pattern is free text.
    spawn(process.execPath, [path.join(process.cwd(), "scripts", "analyze.ts"), "tool", "--pattern", pattern, "--run", String(run_id)], { detached: true, stdio: "ignore", cwd: process.cwd() }).unref()
    return Response.json({ run_id }, { status: 202 })
  }

  const running = await q<{ run_id: number }>(`SELECT run_id::int FROM claude.analysis_runs WHERE status = 'running' AND kind IN ('session', 'synthesis') AND started_at > now() - interval '2 hours' ORDER BY run_id DESC LIMIT 1`)
  if (running.length) return Response.json({ error: "An analysis is already running.", run_id: running[0].run_id }, { status: 409 })

  const script = path.join(process.cwd(), "scripts", "analyze.ts")
  const run = (cmd: string) => spawn("/bin/bash", ["-c", cmd], { detached: true, stdio: "ignore", cwd: process.cwd() }).unref()

  // { action: "sessions", session_ids }: conversations picked on the Conversations page, as one batch run.
  if (action === "sessions" && session_ids) {
    const ids = [...new Set(session_ids.filter((id) => typeof id === "string" && isUuid(id)))].slice(0, 300)
    if (!ids.length) return Response.json({ error: "session_ids must be conversation ids." }, { status: 400 })
    const [{ run_id: batch }] = await q<{ run_id: number }>(`INSERT INTO claude.analysis_runs (kind, model, sessions_total) VALUES ('session', $1, $2) RETURNING run_id::int`, [MODEL, ids.length])
    spawnAnalyser(["sessions", "--sessions", ids.join(","), "--run", String(batch)])
    return Response.json({ run_id: batch }, { status: 202 })
  }

  if (action === "session") {
    if (!session_id || !isUuid(session_id)) return Response.json({ error: "session_id must be a conversation id." }, { status: 400 })
    const exists = await q(`SELECT 1 FROM claude.sessions WHERE session_id = $1`, [session_id])
    if (!exists.length) return Response.json({ error: "Conversation not found." }, { status: 404 })
    const [{ run_id }] = await q<{ run_id: number }>(`INSERT INTO claude.analysis_runs (kind, model) VALUES ('session', $1) RETURNING run_id::int`, [MODEL])
    spawnAnalyser(["sessions", "--session", session_id, "--run", String(run_id)])
    return Response.json({ run_id }, { status: 202 })
  }

  // Reset stops and usage limits from Settings are applied by the analyser to every batch.
  const node = `"${process.execPath}" "${script}"`
  run(action === "all" ? `${node} sessions && ${node} synthesize` : `${node} ${action}`)
  return Response.json({ started: action }, { status: 202 })
}

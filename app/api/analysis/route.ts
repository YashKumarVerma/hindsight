import { spawn } from "node:child_process"
import path from "node:path"
import { isUuid, q } from "@/lib/db"

const MODEL = process.env.ANALYSIS_MODEL ?? "claude-opus-5-5"

// Runs the analyser in the background.
//   { action: "session", session_id } -> one conversation; returns run_id so the UI can open the run page
//   { action: "sessions" | "synthesize" | "all" } -> all pending conversations / proposals / both
export async function POST(req: Request) {
  const { action, session_id } = (await req.json().catch(() => ({}))) as { action?: string; session_id?: string }
  if (!["session", "sessions", "synthesize", "all"].includes(action ?? "")) {
    return Response.json({ error: "action must be 'session', 'sessions', 'synthesize' or 'all'." }, { status: 400 })
  }
  const running = await q<{ run_id: number }>(`SELECT run_id::int FROM claude.analysis_runs WHERE status = 'running' AND started_at > now() - interval '2 hours' ORDER BY run_id DESC LIMIT 1`)
  if (running.length) return Response.json({ error: "An analysis is already running.", run_id: running[0].run_id }, { status: 409 })

  const script = path.join(process.cwd(), "scripts", "analyze.ts")
  const run = (cmd: string) => spawn("/bin/bash", ["-c", cmd], { detached: true, stdio: "ignore", cwd: process.cwd() }).unref()

  if (action === "session") {
    if (!session_id || !isUuid(session_id)) return Response.json({ error: "session_id must be a conversation id." }, { status: 400 })
    const exists = await q(`SELECT 1 FROM claude.sessions WHERE session_id = $1`, [session_id])
    if (!exists.length) return Response.json({ error: "Conversation not found." }, { status: 404 })
    const [{ run_id }] = await q<{ run_id: number }>(`INSERT INTO claude.analysis_runs (kind, model) VALUES ('session', $1) RETURNING run_id::int`, [MODEL])
    run(`node "${script}" sessions --session ${session_id} --run ${run_id}`)
    return Response.json({ run_id }, { status: 202 })
  }

  run(action === "all" ? `node "${script}" sessions && node "${script}" synthesize` : `node "${script}" ${action}`)
  return Response.json({ started: action }, { status: 202 })
}

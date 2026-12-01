import { execFile, spawn } from "node:child_process"
import { homedir } from "node:os"
import path from "node:path"
import { promisify } from "node:util"
import { q } from "@/lib/db"
import { getBacktest } from "@/lib/queries"

const run = promisify(execFile)
const SCRIPT = path.join(process.cwd(), "scripts", "backtest.ts")
// From the home folder: in production the app's folder is .next/standalone, which a rebuild deletes under a running backtest.
const start = (args: string[]) => spawn(process.execPath, ["--no-warnings", SCRIPT, ...args], { detached: true, stdio: "ignore", cwd: homedir() }).unref()
const id = (v: unknown) => (typeof v === "string" || typeof v === "number") && /^\d+$/.test(String(v)) ? String(v) : null

// GET ?proposal_id: the latest backtest, polled while one runs.
export async function GET(req: Request) {
  const p = id(new URL(req.url).searchParams.get("proposal_id"))
  if (!p) return Response.json({ error: "proposal_id is required." }, { status: 400 })
  return Response.json({ backtest: await getBacktest(p) })
}

//   { action: "estimate", proposal_id, conversations }  which findings would be replayed and roughly what it costs (no Claude calls)
//   { action: "start", proposal_id, conversations }     runs it in the background
//   { action: "rejudge", backtest_id }  judge again the cases whose verdict failed (judge calls only)
//   { action: "stop", backtest_id }
export async function POST(req: Request) {
  const body = (await req.json().catch(() => ({}))) as { action?: string; proposal_id?: unknown; backtest_id?: unknown; conversations?: unknown }
  if (body.action === "stop") {
    const b = id(body.backtest_id)
    const [row] = b ? await q<{ pid: number | null }>(`UPDATE claude.backtests SET status = 'stopped', finished_at = now() WHERE backtest_id = $1 AND status = 'running' RETURNING pid`, [b]) : []
    if (!row) return Response.json({ error: "That backtest isn't running." }, { status: 409 })
    if (row.pid) try { process.kill(row.pid, "SIGTERM") } catch { /* already gone */ }
    return Response.json({ ok: true })
  }
  const p = id(body.proposal_id)
  if (!p) return Response.json({ error: "proposal_id is required." }, { status: 400 })
  const n = String(Math.min(Math.max(Number(body.conversations) || 5, 1), 100))
  if (body.action === "estimate") {
    try {
      const { stdout } = await run(process.execPath, ["--no-warnings", SCRIPT, "--proposal", p, "--conversations", n, "--dry-run"], { cwd: process.cwd(), timeout: 60_000 })
      return Response.json(JSON.parse(stdout))
    } catch (e) {
      const msg = ((e as { stderr?: string }).stderr || (e as Error).message).trim().split("\n").at(-1)
      return Response.json({ error: msg }, { status: 400 })
    }
  }
  if (body.action === "start") {
    const running = await q(`SELECT 1 FROM claude.backtests WHERE proposal_id = $1 AND status = 'running' AND started_at > now() - interval '2 hours'`, [p])
    if (running.length) return Response.json({ error: "A backtest of this proposal is already running." }, { status: 409 })
    const [{ backtest_id }] = await q<{ backtest_id: number }>(`INSERT INTO claude.backtests (proposal_id, runs) VALUES ($1, 2) RETURNING backtest_id::int`, [p])
    start(["--proposal", p, "--conversations", n, "--backtest", String(backtest_id)])
    return Response.json({ backtest_id }, { status: 202 })
  }
  if (body.action === "rejudge") {
    const b = id(body.backtest_id)
    if (!b) return Response.json({ error: "backtest_id is required." }, { status: 400 })
    start(["--rejudge", b])
    return Response.json({ ok: true }, { status: 202 })
  }
  return Response.json({ error: "action must be 'estimate', 'start', 'rejudge' or 'stop'." }, { status: 400 })
}

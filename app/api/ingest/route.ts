import { spawn } from "node:child_process"
import { existsSync } from "node:fs"
import { homedir } from "node:os"
import path from "node:path"
import { listRuns } from "@/lib/queries"

const AUTO_MINUTES = 5
const installed = path.join(homedir(), ".local/share/claude-history/ingest.sh")
const plist = path.join(homedir(), "Library/LaunchAgents/local.claude-history.ingest.plist")
// The nightly job runs the installed copy; the button uses the same copy so both behave identically.
const script = () => (existsSync(installed) ? installed : path.join(process.cwd(), "..", "db", "ingest.sh"))

export async function GET() {
  const runs = await listRuns(10)
  return Response.json({ runs, schedule: `Every ${AUTO_MINUTES} min while open${existsSync(plist) ? " · nightly at 02:00" : ""}` })
}

// { auto: true } comes from every open tab once a minute; only one sync per AUTO_MINUTES actually runs.
export async function POST(req: Request) {
  const { auto } = (await req.json().catch(() => ({}))) as { auto?: boolean }
  const [latest] = await listRuns(1)
  if (auto && latest && Date.now() - new Date(latest.started_at).getTime() < AUTO_MINUTES * 60_000) return new Response(null, { status: 204 })
  if (latest?.status === "running") return Response.json({ error: "A sync is already running." }, { status: 409 })
  const child = spawn("/bin/bash", [script()], {
    detached: true,
    stdio: "ignore",
    env: { ...process.env, INGEST_SOURCE: auto ? "auto" : "ui" },
  })
  child.unref()
  return Response.json({ started: true, script: script() }, { status: 202 })
}

import { spawn } from "node:child_process"
import { existsSync } from "node:fs"
import { homedir } from "node:os"
import path from "node:path"
import { listRuns } from "@/lib/queries"
import { getSettings } from "@/lib/settings"

const installed = path.join(homedir(), ".local/share/claude-history/ingest.sh")
const plist = path.join(homedir(), "Library/LaunchAgents/local.claude-history.ingest.plist")
// The nightly job runs the installed copy; the button uses the same copy so both behave identically.
const script = () => (existsSync(installed) ? installed : path.join(process.cwd(), "..", "db", "ingest.sh"))

export async function GET() {
  const [runs, s] = await Promise.all([listRuns(10), getSettings()])
  const parts = [s.autoSyncMinutes ? `Every ${s.autoSyncMinutes} min while open` : "", s.nightly.enabled && existsSync(plist) ? `nightly at ${s.nightly.time}` : ""].filter(Boolean)
  return Response.json({ runs, schedule: parts.join(" · ") || null })
}

// { auto: true } comes from every open tab once a minute; only one sync per Settings interval actually runs (0 = off).
export async function POST(req: Request) {
  const { auto } = (await req.json().catch(() => ({}))) as { auto?: boolean }
  const [latest] = await listRuns(1)
  if (auto) {
    const minutes = (await getSettings()).autoSyncMinutes
    if (!minutes || (latest && Date.now() - new Date(latest.started_at).getTime() < minutes * 60_000)) return new Response(null, { status: 204 })
  }
  if (latest?.status === "running") return Response.json({ error: "A sync is already running." }, { status: 409 })
  const child = spawn("/bin/bash", [script()], {
    detached: true,
    stdio: "ignore",
    env: { ...process.env, INGEST_SOURCE: auto ? "auto" : "ui" },
  })
  child.unref()
  return Response.json({ started: true, script: script() }, { status: 202 })
}

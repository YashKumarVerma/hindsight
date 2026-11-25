import { spawn } from "node:child_process"
import { existsSync } from "node:fs"
import { homedir } from "node:os"
import path from "node:path"
import { listRuns } from "@/lib/queries"

const installed = path.join(homedir(), ".local/share/claude-history/ingest.sh")
const plist = path.join(homedir(), "Library/LaunchAgents/local.claude-history.ingest.plist")
// The nightly job runs the installed copy; the button uses the same copy so both behave identically.
const script = () => (existsSync(installed) ? installed : path.join(process.cwd(), "..", "db", "ingest.sh"))

export async function GET() {
  const runs = await listRuns(10)
  return Response.json({ runs, schedule: existsSync(plist) ? "Nightly at 02:00" : null })
}

export async function POST() {
  const [latest] = await listRuns(1)
  if (latest?.status === "running") return Response.json({ error: "A sync is already running." }, { status: 409 })
  const child = spawn("/bin/bash", [script()], {
    detached: true,
    stdio: "ignore",
    env: { ...process.env, INGEST_SOURCE: "ui" },
  })
  child.unref()
  return Response.json({ started: true, script: script() }, { status: 202 })
}

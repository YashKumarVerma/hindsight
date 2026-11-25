import { execFile } from "node:child_process"
import path from "node:path"
import { promisify } from "node:util"
import { getRateLimits } from "@/lib/queries"

const run = promisify(execFile)

export async function GET() {
  return Response.json(await getRateLimits())
}

// Check now: one tiny headless call whose only job is to read the plan's usage windows.
export async function POST() {
  try {
    await run("node", [path.join(process.cwd(), "scripts", "analyze.ts"), "limits"], { cwd: process.cwd(), timeout: 90_000 })
  } catch (e) {
    const err = e as { stderr?: string; message: string }
    return Response.json({ error: `Could not read the limits: ${(err.stderr || err.message).split("\n").filter((l) => !/Warning|Reparsing|eliminate|trace-warnings/.test(l)).join(" ").slice(0, 300)}` }, { status: 502 })
  }
  return Response.json(await getRateLimits())
}

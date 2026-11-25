import { execFile } from "node:child_process"
import path from "node:path"
import { promisify } from "node:util"
import { ApplyError, applyProposal, undoProposal } from "@/lib/skills"

const run = promisify(execFile)

// { action: "rebuild" | "apply" | "undo", proposal_id }
export async function POST(req: Request) {
  const { action, proposal_id: id } = (await req.json().catch(() => ({}))) as { action?: string; proposal_id?: string }
  if (!/^\d+$/.test(id ?? "")) return Response.json({ error: "proposal_id is required." }, { status: 400 })
  try {
    if (action === "rebuild") {
      await run("node", [path.join(process.cwd(), "scripts", "analyze.ts"), "rebuild", "--proposal", id!], { cwd: process.cwd(), timeout: 600_000 })
      return Response.json({ ok: true })
    }
    if (action === "apply") return Response.json(await applyProposal(id!))
    if (action === "undo") return Response.json((await undoProposal(id!), { ok: true }))
    return Response.json({ error: "action must be 'rebuild', 'apply' or 'undo'." }, { status: 400 })
  } catch (e) {
    if (e instanceof ApplyError) return Response.json({ error: e.message }, { status: e.status })
    const err = e as { stderr?: string; message: string }
    const msg = (err.stderr || err.message).split("\n").filter((l) => l.trim() && !/Warning|Reparsing|eliminate|trace-warnings|^\s+at /.test(l)).join(" ")
    return Response.json({ error: msg.slice(0, 400) }, { status: 500 })
  }
}

import { spawn } from "node:child_process"
import { createReadStream, statSync } from "node:fs"
import path from "node:path"
import { Readable } from "node:stream"
import { BACKUP_DIR, isBackupName, listBackups, readJob, writeJob } from "@/lib/backups"

// ?download=<name> streams that file; otherwise the list and the current or last job (Settings polls it).
export async function GET(req: Request) {
  const name = new URL(req.url).searchParams.get("download")
  if (name === null) return Response.json({ backups: listBackups(), job: readJob() })
  if (!isBackupName(name)) return Response.json({ error: "No such backup." }, { status: 404 })
  const file = path.join(BACKUP_DIR, name)
  const size = (() => { try { return statSync(file).size } catch { return null } })()
  if (size === null) return Response.json({ error: "No such backup." }, { status: 404 })
  return new Response(Readable.toWeb(createReadStream(file)) as ReadableStream, {
    headers: { "content-type": "application/gzip", "content-length": String(size), "content-disposition": `attachment; filename="${name}"` },
  })
}

// { action: "backup" | "restore" (with name) | "cancel" }. Backup and restore run in the background; a restore first saves the current data.
export async function POST(req: Request) {
  const { action, name } = (await req.json().catch(() => ({}))) as { action?: string; name?: unknown }
  const running = readJob()?.state === "running" ? readJob() : null
  if (action === "cancel") {
    if (running) process.kill(running.pid, "SIGTERM")
    return Response.json({ job: readJob() })
  }
  if (action !== "backup" && !(action === "restore" && isBackupName(name)))
    return Response.json({ error: "Send { action: 'backup' | 'restore' | 'cancel' }." }, { status: 400 })
  if (running) return Response.json({ error: `A ${running.kind} is already running.` }, { status: 409 })
  const args = action === "backup" ? ["backup"] : ["restore", name as string]
  // Detached, like a sync, so it outlives the request; the script writes progress to the job file from here on.
  const child = spawn(process.execPath, [path.join(process.cwd(), "scripts", "backup.ts"), ...args], { detached: true, stdio: "ignore" })
  child.unref()
  const job = { pid: child.pid!, kind: action, state: "running", step: "Starting", done: 0, total: 0, bytes: 0, startedAt: new Date().toISOString() } as const
  writeJob(job)
  return Response.json({ job }, { status: 202 })
}

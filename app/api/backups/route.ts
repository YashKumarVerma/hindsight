import { execFile } from "node:child_process"
import { createReadStream, statSync } from "node:fs"
import path from "node:path"
import { Readable } from "node:stream"
import { BACKUP_DIR, isBackupName, listBackups } from "@/lib/backups"

// A child process, so a minute of gzip and JSON never blocks the server.
const run = (args: string[]) =>
  new Promise<string>((resolve, reject) =>
    execFile(process.execPath, [path.join(process.cwd(), "scripts", "backup.ts"), ...args], { maxBuffer: 1 << 20 }, (e, out, err) =>
      e ? reject(new Error(err.trim().split("\n").filter((l) => !/MODULE_TYPELESS|Reparsing|eliminate this|trace-warnings/.test(l)).at(-1) || e.message)) : resolve(out.trim())))

// ?download=<name> streams that file; otherwise the list.
export async function GET(req: Request) {
  const name = new URL(req.url).searchParams.get("download")
  if (name === null) return Response.json({ backups: listBackups() })
  if (!isBackupName(name)) return Response.json({ error: "No such backup." }, { status: 404 })
  const file = path.join(BACKUP_DIR, name)
  const size = (() => { try { return statSync(file).size } catch { return null } })()
  if (size === null) return Response.json({ error: "No such backup." }, { status: 404 })
  return new Response(Readable.toWeb(createReadStream(file)) as ReadableStream, {
    headers: { "content-type": "application/gzip", "content-length": String(size), "content-disposition": `attachment; filename="${name}"` },
  })
}

// { action: "backup" } or { action: "restore", name }. Both wait for the script; a restore first saves the current data.
export async function POST(req: Request) {
  const { action, name } = (await req.json().catch(() => ({}))) as { action?: string; name?: unknown }
  try {
    if (action === "backup") return Response.json({ name: await run(["backup"]), backups: listBackups() })
    if (action === "restore" && isBackupName(name)) return Response.json({ log: await run(["restore", name]), backups: listBackups() })
    return Response.json({ error: "Send { action: 'backup' } or { action: 'restore', name }." }, { status: 400 })
  } catch (e) {
    return Response.json({ error: (e as Error).message }, { status: 500 })
  }
}

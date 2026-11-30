// Which database to use. Pure Node, so scripts/*.ts import it under plain node.
// A connection string (DATABASE_URL, or databaseUrl in ~/.hindsight/config.json) means your own Postgres.
// Without one, the built-in PGlite (scripts/db-server.ts) is started on demand and everything connects to it over pg.
import { spawn } from "node:child_process"
import { closeSync, mkdirSync, openSync, readFileSync, writeFileSync, unlinkSync } from "node:fs"
import net from "node:net"
import { homedir } from "node:os"
import path from "node:path"

export const HOME = process.env.HINDSIGHT_HOME ?? path.join(homedir(), ".hindsight")
export const CONFIG_PATH = path.join(HOME, "config.json")
export const PORT = Number(process.env.HINDSIGHT_DB_PORT ?? 54329)
export const LOCAL_URL = `postgres://postgres@127.0.0.1:${PORT}/postgres`

export function readConfig(): { databaseUrl?: string } {
  try {
    return JSON.parse(readFileSync(CONFIG_PATH, "utf8"))
  } catch {
    return {}
  }
}

export function writeConfig(next: { databaseUrl?: string }) {
  mkdirSync(HOME, { recursive: true })
  writeFileSync(CONFIG_PATH, JSON.stringify(next, null, 2) + "\n", { mode: 0o600 })
}

export const configuredUrl = (): string | null => process.env.DATABASE_URL || readConfig().databaseUrl || null

const reachable = () =>
  new Promise<boolean>((resolve) => {
    const s = net.connect(PORT, "127.0.0.1")
    s.once("connect", () => { s.destroy(); resolve(true) })
    s.once("error", () => resolve(false))
  })

export async function databaseUrl(): Promise<string> {
  const url = configuredUrl()
  if (url) return url
  if (await reachable()) return LOCAL_URL
  mkdirSync(HOME, { recursive: true })
  const log = openSync(path.join(HOME, "db.log"), "a")
  // Two callers racing both spawn one; the second can't get the port and exits.
  spawn(process.execPath, [path.join(process.cwd(), "scripts", "db-server.ts")], { detached: true, stdio: ["ignore", log, log] }).unref()
  closeSync(log)
  for (let i = 0; i < 100; i++) {
    if (await reachable()) return LOCAL_URL
    await new Promise((r) => setTimeout(r, 100))
  }
  throw new Error(`The built-in database didn't start; see ${path.join(HOME, "db.log")}`)
}

// One process at a time per name (sync, analyser). Works the same for PGlite and Postgres; a dead holder's lock is taken over.
// ponytail: two processes taking over the same stale lock at once can both win; add a rename-based steal if that ever shows up.
export function tryLock(name: string): boolean {
  mkdirSync(HOME, { recursive: true })
  const file = path.join(HOME, `${name}.lock`)
  try {
    writeFileSync(file, String(process.pid), { flag: "wx" })
  } catch {
    const pid = Number(readFileSync(file, "utf8"))
    if (pid && pid !== process.pid && alive(pid)) return false
    writeFileSync(file, String(process.pid))
  }
  process.on("exit", () => {
    try {
      if (readFileSync(file, "utf8") === String(process.pid)) unlinkSync(file)
    } catch {}
  })
  return true
}

export function alive(pid: number) {
  try {
    process.kill(pid, 0)
    return true
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === "EPERM"
  }
}

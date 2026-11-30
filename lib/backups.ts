// Backup files in ~/.hindsight/backups, and the one running backup or restore. Pure Node, so scripts/backup.ts can use it.
import { readdirSync, readFileSync, renameSync, statSync, writeFileSync, mkdirSync } from "node:fs"
import path from "node:path"
import { alive, HOME } from "./local-db.ts"

export const BACKUP_DIR = path.join(HOME, "backups")
const JOB_FILE = path.join(BACKUP_DIR, ".job.json")

// Only plain names in BACKUP_DIR: the API takes them from the browser.
export const isBackupName = (name: unknown): name is string => typeof name === "string" && /^[\w.-]+\.jsonl\.gz$/.test(name)

export type Backup = { name: string; bytes: number; at: string }

export function listBackups(): Backup[] {
  let names: string[] = []
  try {
    names = readdirSync(BACKUP_DIR).filter(isBackupName)
  } catch {
    return []
  }
  return names
    .map((name) => {
      const s = statSync(path.join(BACKUP_DIR, name))
      return { name, bytes: s.size, at: s.mtime.toISOString() }
    })
    .sort((a, b) => b.at.localeCompare(a.at))
}

// done/total: heap pages read for a backup, compressed bytes read for a restore.
export type Job = {
  pid: number; kind: "backup" | "restore"; state: "running" | "done" | "failed" | "cancelled"
  step: string; done: number; total: number; bytes: number; startedAt: string; message?: string
}

export function readJob(): Job | null {
  try {
    const job = JSON.parse(readFileSync(JOB_FILE, "utf8")) as Job
    // Killed without a chance to say so.
    if (job.state === "running" && !alive(job.pid)) return { ...job, state: "failed", message: "Stopped before it finished." }
    return job
  } catch {
    return null
  }
}

export function writeJob(job: Job) {
  mkdirSync(BACKUP_DIR, { recursive: true })
  writeFileSync(`${JOB_FILE}.tmp`, JSON.stringify(job))
  renameSync(`${JOB_FILE}.tmp`, JOB_FILE)
}

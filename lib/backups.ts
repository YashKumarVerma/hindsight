// Backup files in ~/.hindsight/backups. Pure Node, so scripts/backup.ts can use it under plain node.
import { readdirSync, statSync } from "node:fs"
import path from "node:path"
import { HOME } from "./local-db.ts"

export const BACKUP_DIR = path.join(HOME, "backups")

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

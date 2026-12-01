// Versions of ~/.claude/skills, so anything Hindsight (or you) changed there can be put back. Pure Node: scripts/skills.ts works when the app doesn't.
// A snapshot is a manifest of every file (symlinked skills followed) pointing at blobs named by their sha256, so unchanged files cost nothing.
import { createHash } from "node:crypto"
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, renameSync, rmdirSync, statSync, unlinkSync, writeFileSync } from "node:fs"
import { homedir } from "node:os"
import path from "node:path"
import { HOME } from "./local-db.ts"

export const SKILLS_DIR = path.join(homedir(), ".claude/skills")
export const SNAPSHOT_DIR = path.join(HOME, "skill-snapshots")
const BLOBS = path.join(SNAPSHOT_DIR, "blobs")
// .git has its own history; node_modules is reinstallable.
const SKIP = new Set([".git", "node_modules", ".DS_Store"])

type Entry = { sha: string; size: number; mtime: number; mode: number }
type Files = Record<string, Entry>
type Changes = { added: string[]; changed: string[]; removed: string[] }
export type Snapshot = { id: string; at: string; reason: string; files: Files; changes: Changes }
// For the list: counts, and which skills changed ("github-pub", "notify" for notify.md).
export type SnapshotInfo = Omit<Snapshot, "files" | "changes"> & { count: number; bytes: number; changes: number; skills: string[] }
export const touchedSkills = (c: Changes) => [...new Set([...c.added, ...c.changed, ...c.removed].map((f) => f.split("/")[0].replace(/\.md$/, "")))]

export const isSnapshotId = (id: unknown): id is string => typeof id === "string" && /^[\w-]+$/.test(id)
const manifest = (id: string) => path.join(SNAPSHOT_DIR, `${id}.json`)

function walk(dir: string, rel: string, prev: Files, out: Files, seen: Set<string>) {
  const real = realpathSync(dir)
  if (seen.has(real)) return
  seen.add(real)
  for (const name of readdirSync(dir).sort()) {
    if (SKIP.has(name)) continue
    const full = path.join(dir, name)
    const key = rel ? `${rel}/${name}` : name
    let st
    try {
      st = statSync(full)
    } catch {
      continue // broken symlink
    }
    if (st.isDirectory()) walk(full, key, prev, out, seen)
    else if (st.isFile()) {
      const old = prev[key]
      if (old && old.size === st.size && old.mtime === st.mtimeMs && existsSync(path.join(BLOBS, old.sha))) {
        out[key] = { ...old, mode: st.mode & 0o777 }
        continue
      }
      const data = readFileSync(full)
      const sha = createHash("sha256").update(data).digest("hex")
      const blob = path.join(BLOBS, sha)
      if (!existsSync(blob)) {
        writeFileSync(`${blob}.tmp`, data)
        renameSync(`${blob}.tmp`, blob)
      }
      out[key] = { sha, size: st.size, mtime: st.mtimeMs, mode: st.mode & 0o777 }
    }
  }
  seen.delete(real)
}

function diff(from: Files, to: Files): Changes {
  const added: string[] = [], changed: string[] = [], removed: string[] = []
  for (const k of Object.keys(to)) if (!from[k]) added.push(k); else if (from[k].sha !== to[k].sha || from[k].mode !== to[k].mode) changed.push(k)
  for (const k of Object.keys(from)) if (!to[k]) removed.push(k)
  return { added, changed, removed }
}

const ids = () => { try { return readdirSync(SNAPSHOT_DIR).filter((f) => f.endsWith(".json")).map((f) => f.slice(0, -5)).sort().reverse() } catch { return [] } }

export function loadSnapshot(id: string): Snapshot | null {
  if (!isSnapshotId(id)) return null
  try { return JSON.parse(readFileSync(manifest(id), "utf8")) } catch { return null }
}

// ponytail: every snapshot is kept and the list reads them all; prune old ones (and unreferenced blobs) if that ever gets slow.
export function listSnapshots(): SnapshotInfo[] {
  return ids().flatMap((id) => {
    const s = loadSnapshot(id)
    if (!s) return []
    const { files, changes, ...rest } = s
    return [{ ...rest, count: Object.keys(files).length, bytes: Object.values(files).reduce((a, f) => a + f.size, 0),
      changes: changes.added.length + changes.changed.length + changes.removed.length, skills: touchedSkills(changes) }]
  })
}

// Returns the latest snapshot instead of a new one when nothing changed since it.
export function takeSnapshot(reason: string): { snapshot: Snapshot; created: boolean } {
  mkdirSync(BLOBS, { recursive: true })
  const latest = ids()[0]
  const prev = (latest && loadSnapshot(latest)) || null
  const files: Files = {}
  if (existsSync(SKILLS_DIR)) walk(SKILLS_DIR, "", prev?.files ?? {}, files, new Set())
  const changes = diff(prev?.files ?? {}, files)
  if (prev && !changes.added.length && !changes.changed.length && !changes.removed.length) return { snapshot: prev, created: false }
  const at = new Date().toISOString()
  const snapshot = { id: at.replace(/[:.]/g, "-"), at, reason, files, changes }
  writeFileSync(`${manifest(snapshot.id)}.tmp`, JSON.stringify(snapshot))
  renameSync(`${manifest(snapshot.id)}.tmp`, manifest(snapshot.id))
  return { snapshot, created: true }
}

// Makes ~/.claude/skills match the snapshot, writing through symlinked skills. What's there now is snapshotted first, so a restore can be undone.
export function restoreSnapshot(id: string) {
  const target = loadSnapshot(id)
  if (!target) throw new Error(`No snapshot ${id}.`)
  const { snapshot: before } = takeSnapshot(`Before restoring ${target.at}`)
  const changes = diff(before.files, target.files)
  for (const k of [...changes.added, ...changes.changed]) {
    const file = path.join(SKILLS_DIR, k)
    mkdirSync(path.dirname(file), { recursive: true })
    writeFileSync(file, readFileSync(path.join(BLOBS, target.files[k].sha)))
    chmodSync(file, target.files[k].mode)
  }
  for (const k of changes.removed) {
    unlinkSync(path.join(SKILLS_DIR, k))
    // Folders the removed files leave empty go too, up to the skills folder itself.
    for (let dir = path.dirname(path.join(SKILLS_DIR, k)); dir !== SKILLS_DIR; dir = path.dirname(dir)) {
      try { rmdirSync(dir) } catch { break }
    }
  }
  return { before: before.id, changes }
}

// The description from SKILL.md frontmatter, including folded (>) and multi-line values.
export function describe(text: string): string | null {
  const m = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text)
  if (!m) return null
  let key = "", desc = ""
  for (const line of m[1].split(/\r?\n/)) {
    const kv = /^([\w-]+):\s*(.*)$/.exec(line)
    if (kv) {
      key = kv[1]
      if (key === "description") desc = /^[|>][-+]?$/.test(kv[2]) ? "" : kv[2]
    } else if (key === "description" && /^\s/.test(line)) desc += " " + line.trim()
  }
  return desc.trim().replace(/^(["'])([\s\S]*)\1$/, "$2") || null
}

import { createHash } from "node:crypto"
import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmdirSync, unlinkSync, writeFileSync } from "node:fs"
import { homedir } from "node:os"
import path from "node:path"
import { q } from "@/lib/db"
import { takeSnapshot } from "@/lib/skill-snapshots"

const ROOT = path.join(homedir(), ".claude/skills")
// Names come from model output: no slashes, dots-only or anything that could leave ~/.claude/skills.
const NAME = /^[a-z0-9][a-z0-9_-]{0,63}$/i

export const sha = (text: string) => createHash("sha256").update(text).digest("hex")

export type SkillOnDisk = { path: string; realPath: string; text: string | null; sha: string | null }

export function readSkill(name: string): SkillOnDisk | null {
  if (!NAME.test(name)) return null
  const file = path.join(ROOT, name, "SKILL.md")
  if (!existsSync(file)) return { path: file, realPath: file, text: null, sha: null }
  const text = readFileSync(file, "utf8")
  return { path: file, realPath: realpathSync(file), text, sha: sha(text) }
}

type Row = { kind: string; name: string; status: string; rebuilt_skill_md: string | null; rebuilt_base_sha: string | null; previous_skill_md: string | null; applied_path: string | null; finding_ids: string[] }
export class ApplyError extends Error {
  constructor(message: string, public status = 409) { super(message) }
}

async function load(id: string) {
  const [p] = await q<Row>(`
    SELECT kind::text, name, status::text, rebuilt_skill_md, rebuilt_base_sha, previous_skill_md, applied_path, finding_ids::text[]
    FROM claude.skill_proposals WHERE proposal_id = $1`, [id])
  if (!p) throw new ApplyError("Proposal not found.", 404)
  const disk = readSkill(p.name)
  if (!disk) throw new ApplyError(`"${p.name}" is not a valid skill folder name.`, 400)
  return { p, disk }
}

export async function applyProposal(id: string) {
  const { p, disk } = await load(id)
  if (p.status !== "accepted") throw new ApplyError(`Only accepted proposals can be applied (this one is ${p.status}).`)
  if (!p.rebuilt_skill_md) throw new ApplyError("Rebuild the SKILL.md first.")
  if (p.kind === "skill_update") {
    if (disk.text == null) throw new ApplyError(`${disk.path} no longer exists.`)
    if (disk.sha !== p.rebuilt_base_sha) throw new ApplyError("SKILL.md changed since the rebuild. Rebuild again so nothing you wrote is lost.")
  } else {
    if (disk.text != null) throw new ApplyError(`${disk.path} already exists. A new skill never overwrites one.`)
    mkdirSync(path.dirname(disk.path), { recursive: true })
  }
  takeSnapshot(`Before applying ${p.name}`)
  writeFileSync(disk.realPath, p.rebuilt_skill_md)
  try {
    await q(`UPDATE claude.skill_proposals SET status = 'applied', previous_skill_md = $2, applied_path = $3, applied_at = now() WHERE proposal_id = $1`,
      [id, disk.text, disk.realPath])
    await q(`UPDATE claude.skill_findings SET status = 'applied' WHERE finding_id = ANY($1::bigint[])`, [p.finding_ids])
  } catch (e) {
    if (disk.text == null) unlinkSync(disk.realPath)
    else writeFileSync(disk.realPath, disk.text)
    throw e
  }
  return { path: disk.realPath }
}

export async function undoProposal(id: string) {
  const { p, disk } = await load(id)
  if (p.status !== "applied" || !p.applied_path) throw new ApplyError("This proposal hasn't been applied.")
  if (disk.sha !== sha(p.rebuilt_skill_md ?? "")) throw new ApplyError("SKILL.md was edited after Apply. Undo would throw those edits away, so revert it by hand.")
  takeSnapshot(`Before undoing ${p.name}`)
  if (p.previous_skill_md == null) {
    unlinkSync(p.applied_path)
    const dir = path.dirname(p.applied_path)
    if (readdirSync(dir).length === 0) rmdirSync(dir)
  } else {
    writeFileSync(p.applied_path, p.previous_skill_md)
  }
  await q(`UPDATE claude.skill_proposals SET status = 'accepted', applied_at = NULL WHERE proposal_id = $1`, [id])
  await q(`UPDATE claude.skill_findings SET status = 'open' WHERE finding_id = ANY($1::bigint[]) AND status = 'applied'`, [p.finding_ids])
}

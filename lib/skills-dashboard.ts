// Everything about the skills you have: what's on disk in ~/.claude/skills, how often they're used, what the analyser found, and how often they changed.
import { lstatSync, readdirSync, readFileSync, realpathSync, statSync } from "node:fs"
import path from "node:path"
import { q } from "./db"
import { describe, listSnapshots, SKILLS_DIR } from "./skill-snapshots"

const DAYS = 30
const SKIP = new Set([".git", "node_modules", ".DS_Store"])

export type SkillCard = {
  name: string; description: string | null; linkedTo: string | null; files: number; bytes: number; edited: string | null
  uses: number; byYou: number; sessions: number; first: string | null; last: string | null; daily: number[]
  lastSession: { id: string; title: string } | null
  findings: number; openFindings: number; proposals: Record<string, number>; versions: number
  // The proposal a click opens: an open or accepted one first, else the last applied.
  proposal: { id: string; status: string } | null
}
export type OtherSkill = { name: string; uses: number; last: string | null; from: "plugin" | "project" | "built-in" | "removed"; dir: string | null; lastSession: { id: string; title: string } | null }
export type SkillsData = { skills: SkillCard[]; others: OtherSkill[]; snapshots: number }

function measure(dir: string, seen = new Set<string>()): { files: number; bytes: number; edited: number } {
  const out = { files: 0, bytes: 0, edited: 0 }
  const real = realpathSync(dir)
  if (seen.has(real)) return out
  seen.add(real)
  for (const name of readdirSync(dir)) {
    if (SKIP.has(name)) continue
    let st
    try { st = statSync(path.join(dir, name)) } catch { continue }
    if (st.isDirectory()) {
      const sub = measure(path.join(dir, name), seen)
      out.files += sub.files; out.bytes += sub.bytes; out.edited = Math.max(out.edited, sub.edited)
    } else if (st.isFile()) {
      out.files++; out.bytes += st.size; out.edited = Math.max(out.edited, st.mtimeMs)
    }
  }
  return out
}

// A skill is a folder (or a symlink to one) holding SKILL.md; loose .md files and other folders aren't loaded by Claude Code.
function onDisk() {
  let names: string[] = []
  try { names = readdirSync(SKILLS_DIR) } catch { return [] }
  return names.sort().flatMap((name) => {
    const dir = path.join(SKILLS_DIR, name)
    let text: string
    try { text = readFileSync(path.join(dir, "SKILL.md"), "utf8") } catch { return [] }
    const linked = lstatSync(dir).isSymbolicLink()
    const m = measure(dir)
    return [{ name, description: describe(text), linkedTo: linked ? realpathSync(dir) : null, files: m.files, bytes: m.bytes, edited: m.edited ? new Date(m.edited).toISOString() : null }]
  })
}

type Usage = { name: string; uses: number; by_you: number; sessions: number; first: Date | null; last: Date | null; dir: string | null }
const TITLE = `coalesce(nullif(s.custom_title, ''), s.ai_title, nullif(left(s.last_prompt, 80), ''), left(s.session_id::text, 8))`

export async function getSkillsData(): Promise<SkillsData> {
  const [usage, recent, lastSessions, findings, proposals, current] = await Promise.all([
    q<Usage>(`SELECT skill_name AS name, count(*)::int AS uses, count(*) FILTER (WHERE source = 'slash_command')::int AS by_you,
                     count(DISTINCT session_id)::int AS sessions, min(invoked_at) AS first, max(invoked_at) AS last, max(skill_base_dir) AS dir
              FROM claude.skill_invocations WHERE NOT is_inherited GROUP BY 1`),
    q<{ name: string; at: Date }>(`SELECT skill_name AS name, invoked_at AS at FROM claude.skill_invocations
              WHERE NOT is_inherited AND invoked_at > now() - interval '${DAYS + 1} days'`),
    q<{ name: string; id: string; title: string }>(`SELECT DISTINCT ON (si.skill_name) si.skill_name AS name, s.session_id::text AS id, ${TITLE} AS title
              FROM claude.skill_invocations si JOIN claude.sessions s USING (session_id)
              WHERE NOT si.is_inherited ORDER BY si.skill_name, si.invoked_at DESC NULLS LAST`),
    q<{ name: string; total: number; open: number }>(`SELECT skill_name AS name, count(*)::int AS total, count(*) FILTER (WHERE status = 'open')::int AS open
              FROM claude.skill_findings GROUP BY 1`),
    q<{ name: string; status: string; n: number }>(`SELECT name, status::text, count(*)::int AS n FROM claude.skill_proposals GROUP BY 1, 2`),
    q<{ name: string; id: string; status: string }>(`SELECT DISTINCT ON (name) name, proposal_id::text AS id, status::text FROM claude.skill_proposals
              WHERE kind = 'skill_update' AND status IN ('open', 'accepted', 'applied') ORDER BY name, status = 'applied', created_at DESC`),
  ])

  const today = new Date(); today.setHours(0, 0, 0, 0)
  const day0 = today.getTime() - (DAYS - 1) * 86_400_000
  const daily = new Map<string, number[]>()
  for (const r of recent) {
    const d = Math.floor((r.at.getTime() - day0) / 86_400_000)
    if (d < 0 || d >= DAYS) continue
    if (!daily.has(r.name)) daily.set(r.name, Array(DAYS).fill(0))
    daily.get(r.name)![d]++
  }
  const byName = <T extends { name: string }>(rows: T[]) => new Map(rows.map((r) => [r.name, r]))
  const use = byName(usage), last = byName(lastSessions), find = byName(findings), cur = byName(current)
  const props = new Map<string, Record<string, number>>()
  for (const p of proposals) props.set(p.name, { ...props.get(p.name), [p.status]: p.n })
  // The first snapshot lists every skill as added; only later ones are edits.
  const snaps = listSnapshots()
  const versions = new Map<string, number>()
  for (const s of snaps.slice(0, -1)) for (const name of s.skills) versions.set(name, (versions.get(name) ?? 0) + 1)
  const iso = (d: Date | null | undefined) => (d ? new Date(d).toISOString() : null)
  const session = (name: string) => { const l = last.get(name); return l ? { id: l.id, title: l.title } : null }

  const disk = onDisk()
  const skills: SkillCard[] = disk.map((d) => {
    const u = use.get(d.name)
    return {
      ...d, uses: u?.uses ?? 0, byYou: u?.by_you ?? 0, sessions: u?.sessions ?? 0, first: iso(u?.first), last: iso(u?.last),
      daily: daily.get(d.name) ?? Array(DAYS).fill(0), lastSession: session(d.name),
      findings: find.get(d.name)?.total ?? 0, openFindings: find.get(d.name)?.open ?? 0, proposals: props.get(d.name) ?? {}, versions: versions.get(d.name) ?? 0,
      proposal: cur.has(d.name) ? { id: cur.get(d.name)!.id, status: cur.get(d.name)!.status } : null,
    }
  })
  const installed = new Set(disk.map((d) => d.name))
  const others: OtherSkill[] = usage.filter((u) => !installed.has(u.name)).map((u) => ({
    name: u.name, uses: u.uses, last: iso(u.last), dir: u.dir, lastSession: session(u.name),
    from: !u.dir || u.dir.includes("/bundled-skills/") ? "built-in" : u.dir.includes("/.claude/plugins/") ? "plugin" : u.dir.startsWith(SKILLS_DIR + "/") ? "removed" : "project",
  }))
  others.sort((a, b) => b.uses - a.uses)
  return { skills, others, snapshots: snaps.length }
}

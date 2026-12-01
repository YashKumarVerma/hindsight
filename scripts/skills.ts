// Skill snapshots from the terminal, for when the app itself won't start.
//   node scripts/skills.ts list | snapshot | restore <id>
import { listSnapshots, restoreSnapshot, takeSnapshot } from "../lib/skill-snapshots.ts"

const [cmd, id] = process.argv.slice(2)
const n = (c: { added: string[]; changed: string[]; removed: string[] }) => `+${c.added.length} ~${c.changed.length} -${c.removed.length}`
try {
  if (cmd === "list") for (const s of listSnapshots()) console.log(`${s.id}  ${s.reason}  (${s.changes} files: ${s.skills.slice(0, 6).join(", ")})`)
  else if (cmd === "snapshot") { const { snapshot, created } = takeSnapshot("From the terminal"); console.log(created ? `saved ${snapshot.id}` : `unchanged since ${snapshot.id}`) }
  else if (cmd === "restore" && id) { const r = restoreSnapshot(id); console.log(`restored ${id} (${n(r.changes)}); what was there before is ${r.before}`) }
  else throw new Error("Usage: node scripts/skills.ts list | snapshot | restore <id>")
} catch (e) {
  console.error((e as Error).message)
  process.exitCode = 1
}

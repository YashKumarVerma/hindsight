// Snapshot, change, restore and restore back, in a throwaway home with a symlinked skill and an executable file.
import assert from "node:assert/strict"
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, statSync, symlinkSync, writeFileSync, existsSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"

const root = mkdtempSync(path.join(tmpdir(), "skill-snapshots-"))
process.env.HOME = path.join(root, "home")
process.env.HINDSIGHT_HOME = path.join(root, "hindsight")
const skills = path.join(root, "home/.claude/skills")
const ext = path.join(root, "ext/b")
mkdirSync(path.join(skills, "a"), { recursive: true })
mkdirSync(ext, { recursive: true })
writeFileSync(path.join(skills, "a/SKILL.md"), "A1")
writeFileSync(path.join(ext, "SKILL.md"), "B1")
writeFileSync(path.join(ext, "run.sh"), "#!/bin/sh\n")
chmodSync(path.join(ext, "run.sh"), 0o755)
symlinkSync(ext, path.join(skills, "b"))

const { takeSnapshot, restoreSnapshot, listSnapshots, describe } = await import("../lib/skill-snapshots.ts")
const first = takeSnapshot("first").snapshot
assert.equal(takeSnapshot("again").created, false)
writeFileSync(path.join(skills, "a/SKILL.md"), "A2")
writeFileSync(path.join(ext, "SKILL.md"), "B2")
mkdirSync(path.join(skills, "new"))
writeFileSync(path.join(skills, "new/SKILL.md"), "N")
const second = takeSnapshot("second").snapshot
assert.deepEqual(second.changes, { added: ["new/SKILL.md"], changed: ["a/SKILL.md", "b/SKILL.md"], removed: [] })

restoreSnapshot(first.id)
assert.equal(readFileSync(path.join(skills, "a/SKILL.md"), "utf8"), "A1")
assert.equal(readFileSync(path.join(ext, "SKILL.md"), "utf8"), "B1", "writes through the symlink")
assert.ok(!existsSync(path.join(skills, "new")), "a folder left empty goes")
assert.equal(statSync(path.join(ext, "run.sh")).mode & 0o777, 0o755)

restoreSnapshot(second.id)
assert.equal(readFileSync(path.join(skills, "new/SKILL.md"), "utf8"), "N")
assert.equal(listSnapshots().length, 3, "restore snapshots what it replaces")
assert.throws(() => restoreSnapshot("../x"))
assert.equal(describe("---\nname: x\ndescription: Use it\n---\nbody"), "Use it")
assert.equal(describe('---\ndescription: "Quoted"\n---'), "Quoted")
assert.equal(describe("---\ndescription: >\n  Folded over\n  two lines\nname: x\n---"), "Folded over two lines")
assert.equal(describe("# Title\n---\ndescription: late\n---"), null, "frontmatter must come first")
console.log("skill snapshots: ok")

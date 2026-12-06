// Builds dist/, the npm package behind `npx hindsight-cc`. Run after `npm run build`; publish with `npm publish dist`.
// npm drops every node_modules folder from a package, so the traced one ships as app/_modules and the CLI renames it back.
import { cpSync, existsSync, readdirSync, readFileSync, readlinkSync, renameSync, rmSync, writeFileSync } from "node:fs"

const root = JSON.parse(readFileSync("package.json", "utf8"))
if (!existsSync(".next/standalone/.next/static")) throw new Error("Run `npm run build` first.")

rmSync("dist", { recursive: true, force: true })
cpSync(".next/standalone", "dist/app", { recursive: true, verbatimSymlinks: true })
renameSync("dist/app/node_modules", "dist/app/_modules")
// Turbopack reaches some packages through hashed symlinks in .next/node_modules (pg-<hash> -> ../../node_modules/pg); the CLI recreates them.
const nm = "dist/app/.next/node_modules"
const links = existsSync(nm) ? Object.fromEntries(readdirSync(nm).map((n) => [n, readlinkSync(`${nm}/${n}`)])) : {}
rmSync(nm, { recursive: true, force: true })
writeFileSync("dist/app/links.json", JSON.stringify(links))
// Next's image optimiser (sharp) is native and only built for this machine; Hindsight serves no images through it.
for (const d of ["_modules/sharp", "_modules/@img"]) rmSync(`dist/app/${d}`, { recursive: true, force: true })
// The build records the builder's folder; it isn't used at runtime, so don't publish it.
for (const f of ["server.js", ".next/required-server-files.json"]) {
  const p = `dist/app/${f}`
  writeFileSync(p, readFileSync(p, "utf8").replaceAll(process.cwd(), "/hindsight"))
}
cpSync("bin", "dist/bin", { recursive: true })
for (const f of ["README.md", "LICENSE"]) cpSync(f, `dist/${f}`)
writeFileSync("dist/package.json", JSON.stringify({
  name: "hindsight-cc",
  version: root.version,
  description: "Look back on your Claude Code conversations to make your skills better.",
  license: root.license,
  repository: "github:YashKumarVerma/hindsight",
  bin: { "hindsight-cc": "bin/hindsight.mjs" },
  engines: { node: ">=23.6" },
  files: ["app", "bin"],
}, null, 2) + "\n")
console.log("dist/ ready: npm pack dist, or npm publish dist")

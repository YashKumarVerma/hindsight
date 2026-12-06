#!/usr/bin/env node
// npx hindsight-cc: runs the prebuilt app from ~/.hindsight/app/<version>.
// Copied out of the npx cache because Node won't run the .ts scripts from inside node_modules.
import { spawn } from "node:child_process"
import { cpSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, symlinkSync } from "node:fs"
import { homedir } from "node:os"
import path from "node:path"

const [major, minor] = process.versions.node.split(".").map(Number)
if (major < 23 || (major === 23 && minor < 6)) {
  console.error(`Hindsight needs Node 23.6 or newer; this is ${process.versions.node}. Try: nvm install 24`)
  process.exit(1)
}

const pkg = path.join(import.meta.dirname, "..")
const { version } = JSON.parse(readFileSync(path.join(pkg, "package.json"), "utf8"))
const home = process.env.HINDSIGHT_HOME ?? path.join(homedir(), ".hindsight")
const app = path.join(home, "app", version)

if (!existsSync(path.join(app, "server.js"))) {
  console.log(`Unpacking Hindsight ${version} into ${app}…`)
  rmSync(app, { recursive: true, force: true })
  cpSync(path.join(pkg, "app"), `${app}.tmp`, { recursive: true })
  const tmp = `${app}.tmp`
  renameSync(path.join(tmp, "_modules"), path.join(tmp, "node_modules"))
  mkdirSync(path.join(tmp, ".next/node_modules"), { recursive: true })
  for (const [name, target] of Object.entries(JSON.parse(readFileSync(path.join(tmp, "links.json"), "utf8"))))
    symlinkSync(target, path.join(tmp, ".next/node_modules", name))
  renameSync(tmp, app)
}

const port = process.env.PORT ?? "3100"
const url = `http://localhost:${port}/setup`
const server = spawn(process.execPath, [path.join(app, "server.js")], { stdio: "inherit", env: { ...process.env, HOSTNAME: "127.0.0.1", PORT: port } })
for (const sig of ["SIGINT", "SIGTERM"]) process.on(sig, () => server.kill(sig))
server.on("exit", (code) => process.exit(code ?? 0))

for (let i = 0; i < 60; i++) {
  await new Promise((r) => setTimeout(r, 500))
  if (await fetch(url).then((r) => r.ok, () => false)) {
    console.log(`\nHindsight is running: ${url}  (Ctrl+C to stop)`)
    if (!process.env.HINDSIGHT_NO_OPEN) spawn(process.platform === "darwin" ? "open" : "xdg-open", [url], { stdio: "ignore", detached: true }).on("error", () => {}).unref()
    break
  }
}

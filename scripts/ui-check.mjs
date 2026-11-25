// Headless check of Hindsight pages: console errors, horizontal overflow at phone width, and screenshots in both themes.
//   node scripts/ui-check.mjs [--out DIR] [--base URL] /path [/path ...]
// Needs the dev server running (npm run dev -- -p 3100) and Google Chrome installed.
import { spawn } from "node:child_process"
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"

const args = process.argv.slice(2)
const opt = (name, fallback) => { const i = args.indexOf(`--${name}`); return i >= 0 ? args.splice(i, 2)[1] : fallback }
const out = opt("out", mkdtempSync(path.join(tmpdir(), "ui-check-")))
const base = opt("base", "http://localhost:3100")
const pages = args.length ? args : ["/"]
const CHROME = process.env.CHROME_BIN ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
const PORT = 9300 + Math.floor(Math.random() * 400)
mkdirSync(out, { recursive: true })

const chrome = spawn(CHROME, ["--headless=new", `--remote-debugging-port=${PORT}`, `--user-data-dir=${mkdtempSync(path.join(tmpdir(), "ui-chrome-"))}`, "about:blank"], { stdio: "ignore" })
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
let tabs
for (let i = 0; i < 50 && !tabs; i++) { await wait(200); tabs = await fetch(`http://127.0.0.1:${PORT}/json`).then((r) => r.json()).catch(() => null) }
if (!tabs) { chrome.kill(); throw new Error("Chrome did not start") }

const ws = new WebSocket(tabs.find((t) => t.type === "page").webSocketDebuggerUrl)
let id = 0
const pending = new Map()
let errors = []
ws.onmessage = (m) => {
  const d = JSON.parse(m.data)
  if (d.method === "Runtime.consoleAPICalled" && d.params.type === "error") errors.push(d.params.args.map((a) => a.value ?? a.description).join(" ").slice(0, 300))
  if (d.method === "Runtime.exceptionThrown") errors.push((d.params.exceptionDetails.exception?.description ?? d.params.exceptionDetails.text).slice(0, 300))
  pending.get(d.id)?.(d.result)
  pending.delete(d.id)
}
await new Promise((r) => (ws.onopen = r))
const send = (method, params = {}) => new Promise((r) => { pending.set(++id, r); ws.send(JSON.stringify({ id, method, params })) })
const ev = async (e) => (await send("Runtime.evaluate", { expression: e, returnByValue: true })).result.value
const size = (width, height, mobile = false) => send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile })
const shot = async (file) => {
  const h = await ev("document.documentElement.scrollHeight")
  const w = await ev("window.innerWidth")
  await size(w, Math.min(h, 6000), w < 500)
  await wait(300)
  writeFileSync(file, Buffer.from((await send("Page.captureScreenshot", { format: "png" })).data, "base64"))
}
const theme = (t) => ev(`localStorage.setItem('theme', '${t}'); document.documentElement.classList.toggle('dark', ${t === "dark"}); document.documentElement.style.colorScheme = '${t}'`)

await send("Page.enable")
await send("Runtime.enable")
let failed = false
for (const p of pages) {
  errors = []
  const slug = p.replace(/[^a-z0-9]+/gi, "-").replace(/^-|-$/g, "") || "home"
  await size(1440, 1000)
  await send("Page.navigate", { url: base + p })
  await wait(7000)
  const status = await ev("document.title + ' | ' + (document.querySelector('h1')?.innerText ?? 'no h1')")
  for (const t of ["light", "dark"]) {
    await theme(t)
    await wait(400) // let colour transitions finish before the screenshot
    await ev("window.scrollTo(0, 0)")
    await shot(path.join(out, `${slug}-${t}.png`))
    await size(1440, 1000)
  }
  await size(400, 900, true)
  await wait(500)
  const overflow = await ev("document.documentElement.scrollWidth - window.innerWidth")
  await shot(path.join(out, `${slug}-mobile.png`))
  const ok = errors.length === 0 && overflow <= 0
  failed ||= !ok
  console.log(`${ok ? "✓" : "✗"} ${p}  ${status}`)
  if (overflow > 0) console.log(`    page scrolls sideways at 400px by ${overflow}px`)
  for (const e of errors) console.log(`    console: ${e}`)
}
console.log(`screenshots: ${out}`)
ws.close()
chrome.kill()
process.exit(failed ? 1 : 0)

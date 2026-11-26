import { execFile } from "node:child_process"
import { existsSync } from "node:fs"
import { homedir } from "node:os"
import path from "node:path"
import { promisify } from "node:util"
import { q } from "./db"
import { normalise, type Settings } from "./settings-schema"

const run = promisify(execFile)
export const NIGHTLY_LABEL = "local.claude-history.ingest"
export const NIGHTLY_PLIST = path.join(homedir(), "Library/LaunchAgents", `${NIGHTLY_LABEL}.plist`)

// One JSON row: few settings, always read together.
export async function getSettings(): Promise<Settings> {
  const [r] = await q<{ value: unknown }>(`SELECT value FROM claude.settings WHERE key = 'app'`)
  return normalise(r?.value)
}

export async function saveSettings(next: Settings) {
  await q(`INSERT INTO claude.settings (key, value, updated_at) VALUES ('app', $1, now())
           ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`, [JSON.stringify(next)])
}

// Points the launchd job at the chosen time, or unloads it. The plist itself comes from db/install-nightly.sh.
export async function applyNightly(n: Settings["nightly"]): Promise<string> {
  if (!existsSync(NIGHTLY_PLIST)) return "The nightly job isn't installed (run db/install-nightly.sh); saved for when it is."
  const domain = `gui/${process.getuid?.() ?? 501}`
  await run("launchctl", ["bootout", `${domain}/${NIGHTLY_LABEL}`]).catch(() => {})
  if (!n.enabled) return "Nightly sync turned off."
  const [h, m] = n.time.split(":").map(Number)
  await run("plutil", ["-replace", "StartCalendarInterval.Hour", "-integer", String(h), NIGHTLY_PLIST])
  await run("plutil", ["-replace", "StartCalendarInterval.Minute", "-integer", String(m), NIGHTLY_PLIST])
  await run("launchctl", ["bootstrap", domain, NIGHTLY_PLIST])
  return `Nightly sync set to ${n.time}.`
}

// What launchd actually has, so the page can show if it drifted from the saved setting.
export async function nightlyStatus(): Promise<{ installed: boolean; loaded: boolean; time: string | null }> {
  if (!existsSync(NIGHTLY_PLIST)) return { installed: false, loaded: false, time: null }
  const read = (key: string) => run("plutil", ["-extract", key, "raw", NIGHTLY_PLIST]).then((r) => r.stdout.trim()).catch(() => null)
  const [h, m] = await Promise.all([read("StartCalendarInterval.Hour"), read("StartCalendarInterval.Minute")])
  const loaded = await run("launchctl", ["print", `gui/${process.getuid?.() ?? 501}/${NIGHTLY_LABEL}`]).then(() => true, () => false)
  return { installed: true, loaded, time: h != null && m != null ? `${h.padStart(2, "0")}:${m.padStart(2, "0")}` : null }
}

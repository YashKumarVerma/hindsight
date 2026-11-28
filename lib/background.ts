import { qCached } from "./db"
import { startIngest } from "./ingest"
import { normalise } from "./settings-schema"
import { OFFSETS_SQL, zoneFromOffsets } from "./timezone"

const g = globalThis as unknown as { hindsightBackground?: boolean }

// Runs once per server process, from instrumentation.ts.
export async function startBackground() {
  if (g.hindsightBackground) return
  g.hindsightBackground = true
  // An explicit TZ wins. Child processes (ingest, analyser) inherit what's set here.
  if (!process.env.TZ) {
    const rows = await qCached<{ offset: string; n: number }>(OFFSETS_SQL).catch(() => [])
    process.env.TZ = zoneFromOffsets(rows, Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC")
  }
  const tick = () => nightly().catch((e: Error) => console.error("Nightly sync check failed:", e.message))
  setInterval(tick, 60_000).unref()
  tick()
}

// Nightly sync while Hindsight runs. If it was closed at the set time, the sync runs when it next starts.
async function nightly() {
  const [row] = await qCached<{ value: unknown }>(`SELECT value FROM claude.settings WHERE key = 'app'`)
  const { nightly } = normalise(row?.value)
  if (!nightly.enabled) return
  const [h, m] = nightly.time.split(":").map(Number)
  const due = new Date()
  due.setHours(h, m, 0, 0)
  if (Date.now() < due.getTime()) return
  const [done] = await qCached(`SELECT 1 FROM claude.ingest_runs WHERE source = 'cron' AND started_at >= $1 LIMIT 1`, [due])
  if (!done) {
    console.log(`Nightly sync (${nightly.time}) starting`)
    startIngest("cron")
  }
}

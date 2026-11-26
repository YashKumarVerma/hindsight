// Settings shape, defaults and validation. Pure (no imports) so scripts/analyze.ts can use it under plain node.

export const MODELS = ["claude-opus-5-5", "claude-sonnet-5-5", "claude-haiku-5-5"] as const
export const AUTO_SYNC_CHOICES = [0, 2, 5, 10, 15, 30] as const

export type Settings = {
  // Stop starting new analysis work once a plan usage window passes this share. Calls already running finish.
  stopFiveHour: { enabled: boolean; atPercent: number }
  stopSevenDay: { enabled: boolean; atPercent: number }
  // Every batch from Insights stops just before the 5-hour window resets (the checkbox starts ticked).
  stopBeforeReset: boolean
  model: (typeof MODELS)[number]
  concurrency: number
  autoSyncMinutes: number // 0 = off
  nightly: { enabled: boolean; time: string } // "HH:MM", local time
}

export const DEFAULTS: Settings = {
  stopFiveHour: { enabled: true, atPercent: 80 },
  stopSevenDay: { enabled: true, atPercent: 90 },
  stopBeforeReset: false,
  model: "claude-opus-5-5",
  concurrency: 2,
  autoSyncMinutes: 5,
  nightly: { enabled: true, time: "02:00" },
}

const pct = (v: unknown, fallback: number) => (typeof v === "number" && Number.isFinite(v) ? Math.min(100, Math.max(5, Math.round(v))) : fallback)
const bool = (v: unknown, fallback: boolean) => (typeof v === "boolean" ? v : fallback)

// Anything missing or invalid falls back to the default, so old rows and partial saves stay safe.
export function normalise(raw: unknown): Settings {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
  const time = typeof r.nightly?.time === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(r.nightly.time) ? r.nightly.time : DEFAULTS.nightly.time
  return {
    stopFiveHour: { enabled: bool(r.stopFiveHour?.enabled, DEFAULTS.stopFiveHour.enabled), atPercent: pct(r.stopFiveHour?.atPercent, DEFAULTS.stopFiveHour.atPercent) },
    stopSevenDay: { enabled: bool(r.stopSevenDay?.enabled, DEFAULTS.stopSevenDay.enabled), atPercent: pct(r.stopSevenDay?.atPercent, DEFAULTS.stopSevenDay.atPercent) },
    stopBeforeReset: bool(r.stopBeforeReset, DEFAULTS.stopBeforeReset),
    model: MODELS.includes(r.model) ? r.model : DEFAULTS.model,
    concurrency: Number.isInteger(r.concurrency) ? Math.min(4, Math.max(1, r.concurrency)) : DEFAULTS.concurrency,
    autoSyncMinutes: (AUTO_SYNC_CHOICES as readonly number[]).includes(r.autoSyncMinutes) ? r.autoSyncMinutes : DEFAULTS.autoSyncMinutes,
    nightly: { enabled: bool(r.nightly?.enabled, DEFAULTS.nightly.enabled), time },
  }
}

// Why analysis should stop given the newest usage reading (fractions 0..1), or null to carry on.
export function usageStopReason(s: Settings, five: number | null, seven: number | null): string | null {
  if (s.stopFiveHour.enabled && five != null && five * 100 >= s.stopFiveHour.atPercent)
    return `Stopped: the 5-hour usage window reached ${Math.round(five * 100)}% (your limit is ${s.stopFiveHour.atPercent}%).`
  if (s.stopSevenDay.enabled && seven != null && seven * 100 >= s.stopSevenDay.atPercent)
    return `Stopped: the weekly usage window reached ${Math.round(seven * 100)}% (your limit is ${s.stopSevenDay.atPercent}%).`
  return null
}

import { q } from "@/lib/db"
import { applyNightly, getSettings, nightlyStatus, saveSettings } from "@/lib/settings"
import { normalise } from "@/lib/settings-schema"

async function usage() {
  const [u] = await q<{ five: number | null; five_resets: Date | null; seven: number | null; seven_resets: Date | null; at: Date }>(`
    SELECT five_hour_utilization::float AS five, five_hour_resets_at AS five_resets, seven_day_utilization::float AS seven, seven_day_resets_at AS seven_resets, captured_at AS at
    FROM claude.rate_limit_snapshots ORDER BY captured_at DESC LIMIT 1`)
  return u ?? null
}

export async function GET() {
  const [settings, nightly, current] = await Promise.all([getSettings(), nightlyStatus(), usage()])
  return Response.json({ settings, nightly, usage: current })
}

// Saves the whole object; invalid fields fall back to defaults. Nightly changes are applied to launchd right away.
export async function PUT(req: Request) {
  const body = await req.json().catch(() => null)
  if (!body || typeof body !== "object") return Response.json({ error: "Send the settings as JSON." }, { status: 400 })
  const before = await getSettings()
  const next = normalise(body)
  await saveSettings(next)
  let nightlyMessage: string | null = null
  if (before.nightly.enabled !== next.nightly.enabled || before.nightly.time !== next.nightly.time) {
    nightlyMessage = await applyNightly(next.nightly).catch((e: Error) => `Saved, but launchd refused: ${e.message.slice(0, 200)}`)
  }
  return Response.json({ settings: next, nightly: await nightlyStatus(), nightlyMessage })
}

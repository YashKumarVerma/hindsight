import { q } from "@/lib/db"
import { getSettings, saveSettings } from "@/lib/settings"
import { normalise } from "@/lib/settings-schema"

async function usage() {
  const [u] = await q<{ five: number | null; five_resets: Date | null; seven: number | null; seven_resets: Date | null; at: Date }>(`
    SELECT five_hour_utilization::float AS five, five_hour_resets_at AS five_resets, seven_day_utilization::float AS seven, seven_day_resets_at AS seven_resets, captured_at AS at
    FROM claude.rate_limit_snapshots ORDER BY captured_at DESC LIMIT 1`)
  return u ?? null
}

export async function GET() {
  const [settings, current] = await Promise.all([getSettings(), usage()])
  return Response.json({ settings, usage: current })
}

// Saves the whole object; invalid fields fall back to defaults. The background scheduler reads it every minute.
export async function PUT(req: Request) {
  const body = await req.json().catch(() => null)
  if (!body || typeof body !== "object") return Response.json({ error: "Send the settings as JSON." }, { status: 400 })
  const next = normalise(body)
  await saveSettings(next)
  return Response.json({ settings: next })
}

import { startIngest } from "@/lib/ingest"
import { listRuns } from "@/lib/queries"
import { getSettings } from "@/lib/settings"

export async function GET() {
  const [runs, s] = await Promise.all([listRuns(10), getSettings()])
  const parts = [s.autoSyncMinutes ? `Every ${s.autoSyncMinutes} min while open` : "", s.nightly.enabled ? `nightly at ${s.nightly.time}` : ""].filter(Boolean)
  return Response.json({ runs, schedule: parts.join(" · ") || null })
}

// { auto: true } comes from every open tab once a minute; only one sync per Settings interval actually runs (0 = off).
export async function POST(req: Request) {
  const { auto } = (await req.json().catch(() => ({}))) as { auto?: boolean }
  const [latest] = await listRuns(1)
  if (auto) {
    const minutes = (await getSettings()).autoSyncMinutes
    if (!minutes || (latest && Date.now() - new Date(latest.started_at).getTime() < minutes * 60_000)) return new Response(null, { status: 204 })
  }
  // A run killed mid-way stays "running"; after an hour it no longer blocks (the script marks it failed).
  if (latest?.status === "running" && Date.now() - new Date(latest.started_at).getTime() < 60 * 60_000) return Response.json({ error: "A sync is already running." }, { status: 409 })
  startIngest(auto ? "auto" : "ui")
  return Response.json({ started: true }, { status: 202 })
}

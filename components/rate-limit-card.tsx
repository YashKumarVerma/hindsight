"use client"

import { useCallback, useEffect, useState } from "react"
import { Gauge, Loader2, RefreshCw } from "lucide-react"
import { Button } from "@/components/ui/button"
import type { LimitWindow, RateLimits } from "@/lib/queries"
import { cn } from "@/lib/utils"

const ms = (d: Date | string) => new Date(d).getTime()

function until(target: number, now: number) {
  const m = Math.max(0, Math.round((target - now) / 60_000))
  if (m < 60) return `${m} min`
  const h = Math.floor(m / 60)
  return h < 48 ? `${h} h ${m % 60} min` : `${Math.floor(h / 24)} d ${h % 24} h`
}
function ago(d: Date | string, now: number) {
  const m = Math.round((now - ms(d)) / 60_000)
  return m < 1 ? "just now" : m < 60 ? `${m} min ago` : `${Math.floor(m / 60)} h ${m % 60} min ago`
}
const clock = (d: Date | string | number) =>
  new Date(d).toLocaleString(undefined, { weekday: "short", hour: "2-digit", minute: "2-digit" })

function WindowRow({ w, now }: { w: LimitWindow; now: number }) {
  const pct = Math.round(w.utilization * 100)
  const tone = pct >= 90 ? "bg-destructive" : pct >= 70 ? "bg-amber-500" : "bg-primary"
  return (
    <div className="space-y-1.5">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <span className="text-sm font-medium">{w.label}</span>
        <span className="text-sm tabular-nums">
          {w.reset_since_check ? <span className="text-muted-foreground">reset since last check</span> : <><span className="font-semibold">{pct}%</span> used</>}
        </span>
      </div>
      <div className="h-2 rounded-full bg-muted">
        <div className={cn("h-2 rounded-full transition-all", w.reset_since_check ? "bg-muted-foreground/30" : tone)} style={{ width: `${w.reset_since_check ? 0 : Math.min(100, pct)}%` }} />
      </div>
      <div className="text-xs text-muted-foreground">
        {w.reset_since_check ? (
          <>Reset at {clock(w.resets_at)}. Check again for the new window&apos;s usage.</>
        ) : (
          <>
            Resets {clock(w.resets_at)} (in {until(ms(w.resets_at), now)}).{" "}
            {w.status && w.status !== "allowed" && <span className="font-medium text-destructive">Status: {w.status}. </span>}
            {w.runs_out_at ? (
              <span className="font-medium text-destructive">At this pace it runs out around {clock(w.runs_out_at)}, {until(ms(w.resets_at), ms(w.runs_out_at))} before the reset.</span>
            ) : w.pace_per_hour != null ? (
              <>At this pace ({(w.pace_per_hour * 100).toFixed(1)}% an hour, {w.pace_basis === "recent" ? "recent" : "average since the window opened"}) it lasts until the reset.</>
            ) : null}
          </>
        )}
      </div>
    </div>
  )
}

export function RateLimitCard({ initial }: { initial: RateLimits }) {
  const [data, setData] = useState(initial)
  const [now, setNow] = useState(() => Date.now())
  const [checking, setChecking] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(async () => {
    const r = await fetch("/api/rate-limits", { cache: "no-store" })
    if (r.ok) setData(await r.json())
  }, [])

  useEffect(() => {
    const tick = setInterval(() => setNow(Date.now()), 30_000)
    const poll = setInterval(load, 60_000)
    return () => { clearInterval(tick); clearInterval(poll) }
  }, [load])

  async function check() {
    setChecking(true)
    setError(null)
    const r = await fetch("/api/rate-limits", { method: "POST" })
    const body = await r.json().catch(() => ({}))
    setChecking(false)
    if (r.ok) { setData(body); setNow(Date.now()) } else setError(body.error ?? "Could not read the limits.")
  }

  return (
    <section className="space-y-4 rounded-xl border bg-card p-4">
      <div className="flex flex-wrap items-start gap-3">
        <div className="min-w-0 flex-1">
          <h2 className="flex items-center gap-2 text-sm font-medium"><Gauge className="size-4" />Claude plan usage</h2>
          <p className="text-xs text-muted-foreground">
            Account-wide, as Claude Code reports it: your interactive sessions count, not just the analyser.
            {data.checked_at && <> Last read {ago(data.checked_at, now)} {data.windows[0]?.source === "probe" ? "by Check now" : "from an analysis call"}.</>}
          </p>
        </div>
        <Button size="sm" variant="outline" onClick={check} disabled={checking}>
          {checking ? <Loader2 className="size-3.5 animate-spin" /> : <RefreshCw className="size-3.5" />}
          {checking ? "Checking" : "Check now"}
        </Button>
      </div>
      {data.windows.length === 0 ? (
        <p className="text-sm text-muted-foreground">No reading yet. Check now makes one tiny Claude call (about $0.01) to read your plan&apos;s usage.</p>
      ) : (
        <div className="grid gap-5 md:grid-cols-2">
          {data.windows.map((w) => <WindowRow key={w.name} w={w} now={now} />)}
        </div>
      )}
      <div className="flex flex-wrap gap-x-4 text-xs text-muted-foreground">
        {data.overage_status && <span>Extra usage beyond the plan: {data.overage_status === "rejected" ? "off, requests stop at 100%" : data.overage_status}</span>}
        <span>Every analysis call records a reading for free; Check now costs about $0.01.</span>
      </div>
      {error && <p className="text-sm text-destructive">{error}</p>}
    </section>
  )
}

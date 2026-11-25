"use client"

import Link from "next/link"
import { useRouter } from "next/navigation"
import { useCallback, useEffect, useRef, useState } from "react"
import { CircleAlert, CircleCheck, RefreshCw } from "lucide-react"
import { Button } from "@/components/ui/button"
import type { IngestRun } from "@/lib/queries"
import { cn } from "@/lib/utils"

function ago(d: string | Date) {
  const s = (Date.now() - new Date(d).getTime()) / 1000
  if (s < 60) return "just now"
  if (s < 3600) return `${Math.floor(s / 60)} min ago`
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`
  return `${Math.floor(s / 86400)} d ago`
}

export function SyncStatus() {
  const router = useRouter()
  const [runs, setRuns] = useState<IngestRun[]>([])
  const [schedule, setSchedule] = useState<string | null>(null)
  const [starting, setStarting] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const watchedRun = useRef<number | null>(null)

  const load = useCallback(async () => {
    const r = await fetch("/api/ingest", { cache: "no-store" })
    if (!r.ok) return
    const data: { runs: IngestRun[]; schedule: string | null } = await r.json()
    setRuns(data.runs)
    setSchedule(data.schedule)
    const latest = data.runs[0]
    if (latest?.status === "running") {
      watchedRun.current = latest.run_id
      setStarting(false)
    } else if (watchedRun.current != null && latest?.run_id === watchedRun.current) {
      watchedRun.current = null
      router.refresh()
    }
  }, [router])

  const running = starting || runs[0]?.status === "running"

  useEffect(() => {
    const first = setTimeout(load, 0)
    const t = setInterval(load, running ? 2000 : 60000)
    return () => { clearTimeout(first); clearInterval(t) }
  }, [load, running])

  // The ⌘K :sync command starts a sync elsewhere; pick it up straight away.
  useEffect(() => {
    const onStart = () => { setStarting(true); setTimeout(load, 1500) }
    window.addEventListener("hindsight:sync-started", onStart)
    return () => window.removeEventListener("hindsight:sync-started", onStart)
  }, [load])

  // Near-realtime: while a tab is visible, ask once a minute; the server decides whether 5 minutes have passed.
  useEffect(() => {
    const tick = async () => {
      if (document.visibilityState !== "visible") return
      const r = await fetch("/api/ingest", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ auto: true }) }).catch(() => null)
      if (r?.status === 202) { setStarting(true); setTimeout(load, 1500) }
    }
    const first = setTimeout(tick, 3000)
    const t = setInterval(tick, 60_000)
    return () => { clearTimeout(first); clearInterval(t) }
  }, [load])

  async function trigger() {
    setError(null)
    setStarting(true)
    const r = await fetch("/api/ingest", { method: "POST" })
    if (!r.ok) {
      setStarting(false)
      setError((await r.json()).error ?? "Could not start the sync.")
    }
    setTimeout(load, 1500)
  }

  const latest = runs[0]
  const lastDone = runs.find((r) => r.status !== "running")
  return (
    <div className="space-y-2 rounded-lg border bg-background p-2.5 text-xs">
      <div className="flex items-start gap-2">
        {running ? (
          <RefreshCw className="mt-0.5 size-3.5 shrink-0 animate-spin text-muted-foreground" />
        ) : lastDone?.status === "success" ? (
          <CircleCheck className="mt-0.5 size-3.5 shrink-0 text-emerald-600" />
        ) : (
          <CircleAlert className="mt-0.5 size-3.5 shrink-0 text-destructive" />
        )}
        <div className="min-w-0 flex-1 space-y-0.5">
          <p className="font-medium">
            {running
              ? "Syncing conversations…"
              : lastDone
                ? lastDone.status === "success"
                  ? `Synced ${ago(lastDone.finished_at ?? lastDone.started_at)}`
                  : `Last sync ${lastDone.status} ${ago(lastDone.started_at)}`
                : "Never synced"}
          </p>
          <p className="text-muted-foreground">
            {running && latest?.status === "running"
              ? `Started ${ago(latest.started_at)} · ${latest.source}`
              : lastDone?.status === "success"
                ? `${(lastDone.events_inserted ?? 0).toLocaleString("en-IN")} new events · ${lastDone.source}`
                : lastDone?.error
                  ? <span className="line-clamp-2 text-destructive">{lastDone.error}</span>
                  : null}
          </p>
          {schedule && <p className="text-muted-foreground">{schedule}</p>}
        </div>
      </div>
      {error && <p className="text-destructive">{error}</p>}
      <div className="flex items-center gap-2">
        <Button size="sm" variant="outline" className="h-7 flex-1" onClick={trigger} disabled={running}>
          <RefreshCw className={cn("size-3.5", running && "animate-spin")} />
          {running ? "Syncing" : "Sync now"}
        </Button>
        <Button size="sm" variant="ghost" className="h-7" nativeButton={false} render={<Link href="/runs" />}>
          History
        </Button>
      </div>
    </div>
  )
}

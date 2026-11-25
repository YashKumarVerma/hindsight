"use client"

import { useRouter } from "next/navigation"
import { useState } from "react"
import { Loader2, Sparkles } from "lucide-react"
import { Button } from "@/components/ui/button"

// Starts an analysis of one conversation and opens its live run page.
export function AnalyseButton({ sessionId, analysed, compact = false }: { sessionId: string; analysed: boolean; compact?: boolean }) {
  const router = useRouter()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function start(e: React.MouseEvent) {
    e.stopPropagation()
    setBusy(true)
    setError(null)
    const r = await fetch("/api/analysis", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ action: "session", session_id: sessionId }) })
    const body = await r.json().catch(() => ({}))
    if (r.ok) return router.push(`/analysis/runs/${body.run_id}`)
    setBusy(false)
    if (r.status === 409 && body.run_id) return router.push(`/analysis/runs/${body.run_id}`)
    setError(body.error ?? "Could not start the analysis.")
  }

  return (
    <span className="inline-flex flex-col items-start gap-1" onClick={(e) => e.stopPropagation()}>
      <Button size="sm" variant={compact ? "ghost" : "outline"} className={compact ? "h-7 px-2" : "h-7"} onClick={start} disabled={busy} title="Analyse this conversation with Hindsight">
        {busy ? <Loader2 className="size-3.5 animate-spin" /> : <Sparkles className="size-3.5" />}
        {analysed ? "Re-analyse" : "Analyse"}
      </Button>
      {error && <span className="max-w-48 text-xs text-destructive">{error}</span>}
    </span>
  )
}

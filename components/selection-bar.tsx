"use client"

import { Loader2, Sparkles, X } from "lucide-react"
import { Button } from "@/components/ui/button"

// Floating bar for bulk actions; appears once something is selected.
export function SelectionBar({ count, noun, detail, action, busy, error, onRun, onClear }: {
  count: number; noun: string; detail?: React.ReactNode; action: string; busy?: boolean; error?: string | null; onRun: () => void; onClear: () => void
}) {
  if (!count && !error) return null
  return (
    <div className="fixed inset-x-0 bottom-4 z-30 flex justify-center px-4 md:left-[var(--sidebar-width)]">
      <div className="flex w-full max-w-2xl flex-wrap items-center gap-3 rounded-xl border bg-background/95 px-4 py-2.5 shadow-lg backdrop-blur">
        <div className="min-w-0 flex-1 text-sm">
          <span className="font-medium tabular-nums">{count} {noun}{count === 1 ? "" : "s"} selected</span>
          {detail && <span className="text-muted-foreground"> · {detail}</span>}
          {error && <div className="text-xs text-destructive">{error}</div>}
        </div>
        <Button variant="ghost" size="sm" onClick={onClear} disabled={busy}><X className="size-3.5" />Clear</Button>
        <Button size="sm" onClick={onRun} disabled={busy || !count}>
          {busy ? <Loader2 className="size-3.5 animate-spin" /> : <Sparkles className="size-3.5" />}{action}
        </Button>
      </div>
    </div>
  )
}

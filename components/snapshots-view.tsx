"use client"

import { useRouter } from "next/navigation"
import { useState } from "react"
import { Camera, Check, CircleAlert, Loader2, RotateCcw } from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import type { SnapshotInfo } from "@/lib/skill-snapshots"
import { cn } from "@/lib/utils"

const names = (skills: string[]) => skills.slice(0, 4).join(", ") + (skills.length > 4 ? ` +${skills.length - 4}` : "")
const when = (d: string) => new Date(d).toLocaleString(undefined, { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })
type Message = { tone: "ok" | "error" | "muted"; text: string } | null

export function SnapshotsView({ initial, dir, store }: { initial: SnapshotInfo[]; dir: string; store: string }) {
  const router = useRouter()
  const [snapshots, setSnapshots] = useState(initial)
  const [busy, setBusy] = useState(false)
  const [confirm, setConfirm] = useState<string | null>(null)
  const [message, setMessage] = useState<Message>(null)

  async function post(body: object) {
    setBusy(true)
    setMessage(null)
    setConfirm(null)
    const r = await fetch("/api/skill-snapshots", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) })
    const res = await r.json().catch(() => ({}))
    setBusy(false)
    if (!r.ok) return setMessage({ tone: "error", text: res.error ?? "Failed." })
    setSnapshots(res.snapshots)
    if (res.restored) {
      const { files, skills } = res.restored as { files: number; skills: string[] }
      setMessage({ tone: "ok", text: files ? `Applied: ${files} file${files === 1 ? "" : "s"} changed in ${names(skills)}. What was there before is saved as the newest snapshot.` : "Your skills already match that snapshot; nothing changed." })
      router.refresh()
    } else setMessage(res.at ? { tone: "muted", text: `Nothing changed since the last snapshot (${when(res.at)}).` } : { tone: "ok", text: "Snapshot taken." })
  }

  return (
    <div className="mx-auto w-full max-w-4xl space-y-6 px-4 py-6 sm:px-6">
      <div className="flex flex-wrap items-start gap-3">
        <div className="min-w-0 basis-full space-y-1 sm:flex-1 sm:basis-auto">
          <h2 className="text-lg font-semibold">Snapshots</h2>
          <p className="text-sm text-muted-foreground">
            Copies of <code className="font-mono text-xs">{dir}</code>, taken when Hindsight starts, before every Apply or Undo, and when you take one. Applying a snapshot puts your skills back the way they were; what&apos;s there now is saved first, so you can always go back.
          </p>
        </div>
        <Button disabled={busy} onClick={() => post({ action: "snapshot" })}>{busy ? <Loader2 className="size-4 animate-spin" /> : <Camera className="size-4" />}Take snapshot</Button>
      </div>
      {message && (
        <p className={cn("flex items-start gap-1.5 text-sm", { ok: "text-emerald-700 dark:text-emerald-400", error: "text-destructive", muted: "text-muted-foreground" }[message.tone])} aria-live="polite">
          {message.tone === "ok" && <Check className="mt-0.5 size-4 shrink-0" />}{message.tone === "error" && <CircleAlert className="mt-0.5 size-4 shrink-0" />}{message.text}
        </p>
      )}
      {snapshots.length ? (
        <ul className="divide-y rounded-xl border bg-card">
          {snapshots.map((s, i) => (
            <li key={s.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3">
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2 text-sm">
                  <span className="tabular-nums">{when(s.at)}</span>
                  {i === 0 && <Badge variant="outline">latest</Badge>}
                </div>
                <div className="truncate text-xs text-muted-foreground">
                  {s.reason} · {i < snapshots.length - 1 ? `changed ${names(s.skills)}` : `first snapshot, ${s.count.toLocaleString()} files`}
                </div>
              </div>
              {confirm === s.id ? (
                <div className="flex items-center gap-2">
                  <span className="text-xs text-muted-foreground">Replace your skills with this snapshot?</span>
                  <Button variant="ghost" size="sm" onClick={() => setConfirm(null)}>Cancel</Button>
                  <Button variant="destructive" size="sm" disabled={busy} onClick={() => post({ action: "restore", id: s.id })}>Apply</Button>
                </div>
              ) : (
                <Button variant="outline" size="sm" disabled={busy} onClick={() => setConfirm(s.id)}><RotateCcw className="size-3.5" />Apply</Button>
              )}
            </li>
          ))}
        </ul>
      ) : (
        <p className="rounded-xl border border-dashed p-8 text-center text-sm text-muted-foreground">No snapshots yet. Take one to start.</p>
      )}
      <p className="text-xs text-muted-foreground">
        Stored in <code className="font-mono">{store}</code>; unchanged files are kept once. If Hindsight won&apos;t start: <code className="font-mono">npm run skills -- list</code>, then <code className="font-mono">npm run skills -- restore &lt;id&gt;</code>.
      </p>
    </div>
  )
}

"use client"

import { useRouter } from "next/navigation"
import { useState } from "react"
import { Check, CircleAlert, Clock, Cpu, Gauge, Loader2, RefreshCw } from "lucide-react"
import { Button } from "@/components/ui/button"
import { AUTO_SYNC_CHOICES, MODELS, type Settings } from "@/lib/settings-schema"
import { cn } from "@/lib/utils"

type Usage = { five: number | null; five_resets: string | null; seven: number | null; seven_resets: string | null; at: string } | null
type Nightly = { installed: boolean; loaded: boolean; time: string | null }

const MODEL_INFO: Record<string, { label: string; note: string }> = {
  "claude-opus-5-5": { label: "Opus 5.5", note: "Best findings, highest cost" },
  "claude-sonnet-5-5": { label: "Sonnet 5.5", note: "Cheaper, still solid findings" },
  "claude-haiku-5-5": { label: "Haiku 5.5", note: "Cheapest, shallower findings" },
}
const when = (d: string | null, withDay = false) =>
  d ? new Date(d).toLocaleString("en-IN", withDay ? { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" } : { hour: "2-digit", minute: "2-digit" }) : "—"

function Switch({ on, onChange, label }: { on: boolean; onChange: (v: boolean) => void; label: string }) {
  return (
    <button role="switch" aria-checked={on} aria-label={label} onClick={() => onChange(!on)}
      className={cn("relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none", on ? "bg-foreground" : "bg-muted-foreground/30")}>
      <span className={cn("inline-block size-4 rounded-full bg-background shadow transition-transform", on ? "translate-x-4.5" : "translate-x-0.5")} />
    </button>
  )
}

function Segmented<T extends string | number>({ value, options, onChange, render }: { value: T; options: readonly T[]; onChange: (v: T) => void; render: (v: T) => React.ReactNode }) {
  return (
    <div className="inline-flex flex-wrap rounded-lg bg-muted p-0.5">
      {options.map((o) => (
        <button key={String(o)} onClick={() => onChange(o)}
          className={cn("rounded-md px-3 py-1 text-sm transition-colors", o === value ? "bg-background font-medium text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground")}>
          {render(o)}
        </button>
      ))}
    </div>
  )
}

function Card({ icon: Icon, title, description, children }: { icon: typeof Gauge; title: string; description: string; children: React.ReactNode }) {
  return (
    <section className="rounded-xl border bg-card">
      <header className="flex gap-3 border-b px-5 py-4">
        <Icon className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
        <div>
          <h2 className="text-sm font-semibold">{title}</h2>
          <p className="text-sm text-muted-foreground">{description}</p>
        </div>
      </header>
      <div className="divide-y">{children}</div>
    </section>
  )
}

function Row({ title, hint, control, children }: { title: string; hint?: React.ReactNode; control?: React.ReactNode; children?: React.ReactNode }) {
  return (
    <div className="space-y-3 px-5 py-4">
      <div className="flex items-start gap-4">
        <div className="min-w-0 flex-1">
          <div className="text-sm font-medium">{title}</div>
          {hint && <div className="text-sm text-muted-foreground">{hint}</div>}
        </div>
        {control}
      </div>
      {children}
    </div>
  )
}

// Current usage as a fill, the limit as a draggable marker on the same 0–100% track.
function LimitBar({ used, limit, enabled, onLimit }: { used: number | null; limit: number; enabled: boolean; onLimit: (v: number) => void }) {
  const usedPct = used == null ? null : Math.round(used * 100)
  const over = usedPct != null && usedPct >= limit
  return (
    <div className={cn("space-y-1.5", !enabled && "opacity-40")}>
      <div className="relative h-8">
        <div className="absolute inset-x-0 top-3 h-2 overflow-hidden rounded-full bg-muted">
          {usedPct != null && <div className={cn("h-full rounded-full transition-[width]", over ? "bg-destructive" : "bg-[var(--viz-3)]")} style={{ width: `${usedPct}%` }} />}
        </div>
        <div className="pointer-events-none absolute top-2 size-4 -translate-x-1/2 rounded-full border-2 border-foreground bg-background shadow-sm" style={{ left: `${limit}%` }} />
        <input type="range" min={5} max={100} step={5} value={limit} disabled={!enabled} onChange={(e) => onLimit(Number(e.target.value))}
          aria-label="Stop at this share of the window" className="absolute inset-0 w-full cursor-pointer opacity-0 disabled:cursor-not-allowed" />
      </div>
      <div className="flex justify-between text-xs text-muted-foreground tabular-nums">
        <span>{usedPct == null ? "No usage reading yet" : <>Now <span className={cn("font-medium", over ? "text-destructive" : "text-foreground")}>{usedPct}%</span>{over && " (over your limit; batches won't start)"}</>}</span>
        <span>Stop at <span className="font-medium text-foreground">{limit}%</span></span>
      </div>
    </div>
  )
}

export function SettingsView({ initial, nightly: initialNightly, usage }: { initial: Settings; nightly: Nightly; usage: Usage }) {
  const router = useRouter()
  const [saved, setSaved] = useState(initial)
  const [s, setS] = useState(initial)
  const [nightly, setNightly] = useState(initialNightly)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null)
  const dirty = JSON.stringify(s) !== JSON.stringify(saved)
  const set = <K extends keyof Settings>(k: K, v: Settings[K]) => { setS((p) => ({ ...p, [k]: v })); setMessage(null) }

  async function save() {
    setBusy(true)
    const r = await fetch("/api/settings", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify(s) })
    const body = await r.json().catch(() => ({}))
    setBusy(false)
    if (!r.ok) return setMessage({ ok: false, text: body.error ?? "Could not save." })
    setSaved(body.settings)
    setS(body.settings)
    setNightly(body.nightly)
    setMessage({ ok: !String(body.nightlyMessage ?? "").startsWith("Saved, but"), text: body.nightlyMessage ? `Saved. ${body.nightlyMessage}` : "Saved." })
    router.refresh()
  }

  const drift = nightly.installed && s.nightly.enabled && saved.nightly.enabled && (!nightly.loaded || (nightly.time && nightly.time !== saved.nightly.time))

  return (
    <div className="mx-auto w-full max-w-3xl space-y-6 px-4 py-6 pb-28 sm:px-6">
      <Card icon={Gauge} title="Usage limits" description="Analysis spends your Claude plan. Stop batches before they eat into the windows you need for your own work.">
        <Row title="Stop before the 5-hour window resets" hint={<>Resets at {when(usage?.five_resets ?? null)}. Batches spend only what&apos;s left of this window, so the fresh one stays yours.</>}
          control={<Switch label="Stop before the 5-hour window resets" on={s.stopBeforeReset} onChange={(v) => set("stopBeforeReset", v)} />} />
        <Row title="Stop before the weekly window resets" hint={<>Resets {when(usage?.seven_resets ?? null, true)}. Same, for the 7-day window.</>}
          control={<Switch label="Stop before the weekly window resets" on={s.stopBeforeWeeklyReset} onChange={(v) => set("stopBeforeWeeklyReset", v)} />} />
        <Row title="5-hour window usage" hint="Stop starting new conversations past this share. Calls already running finish."
          control={<Switch label="Stop at a share of the 5-hour window" on={s.stopFiveHour.enabled} onChange={(v) => set("stopFiveHour", { ...s.stopFiveHour, enabled: v })} />}>
          <LimitBar used={usage?.five ?? null} limit={s.stopFiveHour.atPercent} enabled={s.stopFiveHour.enabled} onLimit={(v) => set("stopFiveHour", { ...s.stopFiveHour, atPercent: v })} />
        </Row>
        <Row title="Weekly window usage" hint="Same, for the 7-day window."
          control={<Switch label="Stop at a share of the weekly window" on={s.stopSevenDay.enabled} onChange={(v) => set("stopSevenDay", { ...s.stopSevenDay, enabled: v })} />}>
          <LimitBar used={usage?.seven ?? null} limit={s.stopSevenDay.atPercent} enabled={s.stopSevenDay.enabled} onLimit={(v) => set("stopSevenDay", { ...s.stopSevenDay, atPercent: v })} />
        </Row>
        <p className="px-5 py-3 text-xs text-muted-foreground">
          These apply to every batch: Analyse pending, conversations you pick, synthesis and tool designs. Near a reset nothing new starts in the last 2 minutes and calls still running 30 s before are cut. Readings come from every analysis call and &quot;Check now&quot;{usage ? `; last one ${when(usage.at, true)}` : ""}. A single conversation you analyse by hand isn&apos;t limited.
        </p>
      </Card>

      <Card icon={Cpu} title="Analysis" description="How the analyser reads your conversations.">
        <Row title="Model" hint={MODEL_INFO[s.model]?.note}>
          <Segmented value={s.model} options={MODELS} onChange={(v) => set("model", v)} render={(v) => MODEL_INFO[v]?.label ?? v} />
        </Row>
        <Row title="Conversations at once" hint="More finishes a batch sooner but spends the window faster.">
          <Segmented value={s.concurrency} options={[1, 2, 3, 4] as const} onChange={(v) => set("concurrency", v)} render={(v) => String(v)} />
        </Row>
      </Card>

      <Card icon={RefreshCw} title="Sync" description="When new Claude Code conversations are copied into the database.">
        <Row title="While Hindsight is open" hint="Any open tab triggers it; several tabs still mean one sync.">
          <Segmented value={s.autoSyncMinutes} options={AUTO_SYNC_CHOICES} onChange={(v) => set("autoSyncMinutes", v)} render={(v) => (v ? `${v} min` : "Off")} />
        </Row>
        <Row title="Nightly sync" hint={nightly.installed ? "A launchd job; runs on wake if the Mac was asleep at that time." : "The launchd job isn't installed. Run db/install-nightly.sh once; it will use the time saved here."}
          control={<Switch label="Nightly sync" on={s.nightly.enabled} onChange={(v) => set("nightly", { ...s.nightly, enabled: v })} />}>
          <div className={cn("flex flex-wrap items-center gap-3", !s.nightly.enabled && "opacity-40")}>
            <label className="flex items-center gap-2 text-sm">
              <Clock className="size-4 text-muted-foreground" />
              <input type="time" value={s.nightly.time} disabled={!s.nightly.enabled} onChange={(e) => e.target.value && set("nightly", { ...s.nightly, time: e.target.value })}
                className="rounded-md border bg-background px-2 py-1 text-sm tabular-nums" />
            </label>
            <span className="text-xs text-muted-foreground">
              {!nightly.installed ? "Not installed" : nightly.loaded ? `launchd runs it at ${nightly.time ?? "?"}` : "launchd job not loaded"}
            </span>
          </div>
          {drift && <p className="text-xs text-destructive">launchd doesn&apos;t match the saved time. Save again to re-apply it.</p>}
        </Row>
      </Card>

      {(dirty || message) && (
        <div className="fixed inset-x-0 bottom-0 z-20 border-t bg-background/90 backdrop-blur md:left-[var(--sidebar-width)]">
          <div className="mx-auto flex max-w-3xl items-center gap-3 px-4 py-3 sm:px-6">
            <span className={cn("flex-1 text-sm", message ? (message.ok ? "text-emerald-700 dark:text-emerald-400" : "text-destructive") : "text-muted-foreground")}>
              {message ? <span className="inline-flex items-center gap-1.5">{message.ok ? <Check className="size-4" /> : <CircleAlert className="size-4" />}{message.text}</span> : "You have unsaved changes."}
            </span>
            {dirty && <Button variant="ghost" size="sm" onClick={() => { setS(saved); setMessage(null) }}>Discard</Button>}
            {dirty && <Button size="sm" onClick={save} disabled={busy}>{busy && <Loader2 className="size-3.5 animate-spin" />}Save changes</Button>}
          </div>
        </div>
      )}
    </div>
  )
}

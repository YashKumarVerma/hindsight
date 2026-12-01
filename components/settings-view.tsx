"use client"

import { useRouter } from "next/navigation"
import { useEffect, useState } from "react"
import { Archive, Check, CircleAlert, Clock, Cpu, Database, Download, Gauge, History, Loader2, RefreshCw, RotateCcw } from "lucide-react"
import { Button } from "@/components/ui/button"
import { AUTO_SYNC_CHOICES, MODELS, type Settings } from "@/lib/settings-schema"
import type { SnapshotInfo } from "@/lib/skill-snapshots"
import { cn } from "@/lib/utils"

type Usage = { five: number | null; five_resets: string | null; seven: number | null; seven_resets: string | null; at: string } | null

const MODEL_INFO: Record<string, { label: string; note: string }> = {
  "claude-opus-5-5": { label: "Opus 5.5", note: "Best findings, highest cost" },
  "claude-sonnet-5-5": { label: "Sonnet 5.5", note: "Cheaper, still solid findings" },
  "claude-haiku-5-5": { label: "Haiku 5.5", note: "Cheapest, shallower findings" },
}
const when = (d: string | null, withDay = false) =>
  d ? new Date(d).toLocaleString(undefined, withDay ? { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" } : { hour: "2-digit", minute: "2-digit" }) : "—"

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

function Card({ icon: Icon, title, description, children, id }: { icon: typeof Gauge; title: string; description: string; children: React.ReactNode; id?: string }) {
  return (
    <section id={id} className="scroll-mt-4 rounded-xl border bg-card">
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

type Backup = { name: string; bytes: number; at: string }
type DatabaseInfo = { url: string | null; fromEnv: boolean; home: string; backupDir: string; backups: Backup[]; job: Job | null }

function DatabaseCard({ database }: { database: DatabaseInfo }) {
  const router = useRouter()
  const [url, setUrl] = useState("")
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function use(next: string) {
    setBusy(true)
    setError(null)
    const r = await fetch("/api/database", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ url: next }) })
    const body = await r.json().catch(() => ({}))
    setBusy(false)
    if (!r.ok) return setError(body.error ?? "Could not switch.")
    setUrl("")
    router.refresh()
  }

  return (
    <Card icon={Database} title="Database" description="Where your conversations and analysis are kept.">
      <Row title={database.url ? "Your Postgres" : "Built-in"}
        hint={database.url ? <span className="break-all font-mono text-xs">{database.url}</span> : <>Stored in <span className="font-mono text-xs">{database.home}/pgdata</span>. Nothing to install.</>}
        control={database.url && !database.fromEnv ? <Button variant="outline" size="sm" disabled={busy} onClick={() => use("")}>Use built-in</Button> : undefined} />
      {database.fromEnv ? (
        <p className="px-5 py-3 text-xs text-muted-foreground">Set by the DATABASE_URL environment variable; change it there.</p>
      ) : (
        <Row title="Use your own Postgres" hint="Paste a connection string. Hindsight checks it, creates the tables and syncs your conversations into it. The other database keeps its data.">
          <form className="flex flex-col gap-2 sm:flex-row" onSubmit={(e) => { e.preventDefault(); if (url.trim()) use(url) }}>
            <input value={url} onChange={(e) => { setUrl(e.target.value); setError(null) }} placeholder="postgres://user:password@host:5432/claude_history"
              spellCheck={false} autoComplete="off" aria-label="Postgres connection string"
              className="min-w-0 flex-1 rounded-md border bg-background px-2 py-1 font-mono text-sm" />
            <Button type="submit" size="sm" disabled={busy || !url.trim()}>{busy && <Loader2 className="size-3.5 animate-spin" />}Connect</Button>
          </form>
          {error && <p className="flex items-start gap-1.5 text-sm text-destructive"><CircleAlert className="mt-0.5 size-4 shrink-0" />{error}</p>}
        </Row>
      )}
    </Card>
  )
}

const mb = (b: number) => `${(b / 1e6).toLocaleString(undefined, { maximumFractionDigits: b < 1e7 ? 1 : 0 })} MB`

type Job = { kind: "backup" | "restore"; state: "running" | "done" | "failed" | "cancelled"; step: string; done: number; total: number; bytes: number; startedAt: string; message?: string }

function Progress({ job, now, onCancel, cancelling }: { job: Job; now: number; onCancel: () => void; cancelling: boolean }) {
  const pct = job.total ? Math.min(100, Math.round((job.done / job.total) * 100)) : 0
  const secs = Math.max(0, Math.round((now - new Date(job.startedAt).getTime()) / 1000))
  return (
    <div className="space-y-2 px-5 py-4" aria-live="polite">
      <div className="flex items-center gap-3">
        <Loader2 className="size-4 shrink-0 animate-spin text-muted-foreground" />
        <div className="min-w-0 flex-1 truncate text-sm">{job.step}</div>
        <Button variant="outline" size="sm" disabled={cancelling} onClick={onCancel}>{cancelling ? "Cancelling…" : "Cancel"}</Button>
      </div>
      <div className="h-2 overflow-hidden rounded-full bg-muted" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100} aria-label={job.step}>
        <div className="h-full rounded-full bg-[var(--viz-3)] transition-[width]" style={{ width: `${pct}%` }} />
      </div>
      <div className="flex justify-between text-xs text-muted-foreground tabular-nums">
        <span>{pct}%{job.bytes > 0 && ` · ${mb(job.bytes)} written`}</span>
        <span>{Math.floor(secs / 60)}:{String(secs % 60).padStart(2, "0")}</span>
      </div>
    </div>
  )
}

function BackupsCard({ dir, initial, initialJob }: { dir: string; initial: Backup[]; initialJob: Job | null }) {
  const router = useRouter()
  const [backups, setBackups] = useState(initial)
  // A job already running when the page loads (started from another tab or the terminal) shows its progress too.
  const [job, setJob] = useState<Job | null>(initialJob?.state === "running" ? initialJob : null)
  const [now, setNow] = useState(() => Date.now())
  const [cancelling, setCancelling] = useState(false)
  const [confirm, setConfirm] = useState<string | null>(null)
  const [message, setMessage] = useState<{ tone: "ok" | "error" | "muted"; text: string } | null>(null)
  const running = job?.state === "running"

  useEffect(() => {
    if (!running) return
    const t = setInterval(async () => {
      setNow(Date.now())
      const res = await fetch("/api/backups").then((r) => r.json()).catch(() => null)
      if (!res) return
      setBackups(res.backups)
      const next = res.job as Job | null
      if (next?.state === "running") return setJob(next)
      setJob(null)
      setCancelling(false)
      setMessage({ tone: next?.state === "done" ? "ok" : next?.state === "cancelled" ? "muted" : "error", text: next?.message ?? "Finished." })
      router.refresh()
    }, 700)
    return () => clearInterval(t)
  }, [running, router])

  async function start(body: object) {
    setMessage(null)
    setConfirm(null)
    const r = await fetch("/api/backups", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) })
    const res = await r.json().catch(() => ({}))
    if (!r.ok) return setMessage({ tone: "error", text: res.error ?? "Couldn't start." })
    setNow(Date.now())
    setJob(res.job)
  }

  async function cancel() {
    setCancelling(true)
    await fetch("/api/backups", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ action: "cancel" }) })
  }

  return (
    <Card icon={Archive} title="Backups" description="A snapshot of everything: conversations, analysis, proposals and settings. Restores into the built-in database or your own Postgres.">
      <Row title="Back up now" hint={<>Saved in <span className="font-mono text-xs">{dir}</span>. To restore a backup from elsewhere, copy it into that folder.</>}
        control={<Button size="sm" disabled={running} onClick={() => start({ action: "backup" })}>Back up</Button>}>
        {message && <p className={cn("flex items-start gap-1.5 text-sm", { ok: "text-emerald-700 dark:text-emerald-400", error: "text-destructive", muted: "text-muted-foreground" }[message.tone])}>
          {message.tone === "ok" && <Check className="mt-0.5 size-4 shrink-0" />}{message.tone === "error" && <CircleAlert className="mt-0.5 size-4 shrink-0" />}{message.text}</p>}
      </Row>
      {job && running && <Progress job={job} now={now} onCancel={cancel} cancelling={cancelling} />}
      {backups.length > 0 && (
        <ul className="divide-y">
          {backups.map((b) => (
            <li key={b.name} className="flex flex-wrap items-center gap-x-4 gap-y-2 px-5 py-3">
              <div className="min-w-0 flex-1">
                <div className="truncate font-mono text-xs">{b.name}</div>
                <div className="text-xs text-muted-foreground tabular-nums">{when(b.at, true)} · {mb(b.bytes)}</div>
              </div>
              {confirm === b.name ? (
                <div className="flex items-center gap-2">
                  <span className="text-xs text-muted-foreground">Replace all data? Current data is backed up first.</span>
                  <Button variant="ghost" size="sm" onClick={() => setConfirm(null)}>Cancel</Button>
                  <Button variant="destructive" size="sm" onClick={() => start({ action: "restore", name: b.name })}>Restore</Button>
                </div>
              ) : (
                <div className="flex items-center gap-2">
                  <Button variant="outline" size="sm" nativeButton={false} render={<a href={`/api/backups?download=${encodeURIComponent(b.name)}`} download />}><Download className="size-3.5" />Download</Button>
                  <Button variant="outline" size="sm" disabled={running} onClick={() => setConfirm(b.name)}><RotateCcw className="size-3.5" />Restore</Button>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
    </Card>
  )
}

type SkillsInfo = { dir: string; store: string; snapshots: SnapshotInfo[] }

const names = (skills: string[]) => skills.slice(0, 4).join(", ") + (skills.length > 4 ? ` +${skills.length - 4}` : "")

function SkillSnapshotsCard({ skills }: { skills: SkillsInfo }) {
  const router = useRouter()
  const [snapshots, setSnapshots] = useState(skills.snapshots)
  const [busy, setBusy] = useState(false)
  const [confirm, setConfirm] = useState<string | null>(null)
  const [message, setMessage] = useState<{ tone: "ok" | "error" | "muted"; text: string } | null>(null)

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
      const { files: n, skills } = res.restored as { files: number; skills: string[] }
      setMessage({ tone: "ok", text: n ? `Restored: ${n} file${n === 1 ? "" : "s"} put back (${names(skills)}). What was there before is the newest snapshot.` : "Already matched that snapshot; nothing changed." })
      router.refresh()
    } else setMessage({ tone: res.at ? "muted" : "ok", text: res.at ? `Nothing changed since the snapshot of ${when(res.at, true)}.` : "Snapshot saved." })
  }

  return (
    <Card id="skill-snapshots" icon={History} title="Skill snapshots" description="Versions of your skills folder. Taken when Hindsight starts and before every Apply or Undo, so you can always go back.">
      <Row title="Snapshot now" hint={<>Covers <span className="font-mono text-xs">{skills.dir}</span>, following symlinked skills. Stored in <span className="font-mono text-xs">{skills.store}</span>. If Hindsight won&apos;t start, <span className="font-mono text-xs">npm run skills -- list</span> and <span className="font-mono text-xs">restore &lt;id&gt;</span> do the same from a terminal.</>}
        control={<Button size="sm" disabled={busy} onClick={() => post({ action: "snapshot" })}>{busy && <Loader2 className="size-3.5 animate-spin" />}Snapshot</Button>}>
        {message && <p className={cn("flex items-start gap-1.5 text-sm", { ok: "text-emerald-700 dark:text-emerald-400", error: "text-destructive", muted: "text-muted-foreground" }[message.tone])}>
          {message.tone === "ok" && <Check className="mt-0.5 size-4 shrink-0" />}{message.tone === "error" && <CircleAlert className="mt-0.5 size-4 shrink-0" />}{message.text}</p>}
      </Row>
      {snapshots.length > 0 && (
        <ul className="max-h-96 divide-y overflow-y-auto">
          {snapshots.map((s, i) => (
            <li key={s.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 px-5 py-3">
              <div className="min-w-0 flex-1">
                <div className="truncate text-sm">{s.reason}{i === 0 && <span className="ml-2 rounded bg-muted px-1.5 py-0.5 text-xs text-muted-foreground">latest</span>}</div>
                <div className="truncate text-xs text-muted-foreground tabular-nums">
                  {when(s.at, true)} · {s.count.toLocaleString()} files · {mb(s.bytes)}
                  {i < snapshots.length - 1 ? ` · changed ${names(s.skills)}` : " · first snapshot"}
                </div>
              </div>
              {confirm === s.id ? (
                <div className="flex items-center gap-2">
                  <span className="text-xs text-muted-foreground">Put skills back to this? Current ones are snapshotted first.</span>
                  <Button variant="ghost" size="sm" onClick={() => setConfirm(null)}>Cancel</Button>
                  <Button variant="destructive" size="sm" disabled={busy} onClick={() => post({ action: "restore", id: s.id })}>Restore</Button>
                </div>
              ) : (
                <Button variant="outline" size="sm" disabled={busy} onClick={() => setConfirm(s.id)}><RotateCcw className="size-3.5" />Restore</Button>
              )}
            </li>
          ))}
        </ul>
      )}
    </Card>
  )
}

export function SettingsView({ initial, lastNightly, usage, database, skills }: { initial: Settings; lastNightly: string | null; usage: Usage; database: DatabaseInfo; skills: SkillsInfo }) {
  const router = useRouter()
  const [saved, setSaved] = useState(initial)
  const [s, setS] = useState(initial)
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
    setMessage({ ok: true, text: "Saved." })
    router.refresh()
  }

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
        <Row title="Nightly sync" hint="Runs while Hindsight is running. If it was closed at that time, the sync runs when Hindsight next starts."
          control={<Switch label="Nightly sync" on={s.nightly.enabled} onChange={(v) => set("nightly", { ...s.nightly, enabled: v })} />}>
          <div className={cn("flex flex-wrap items-center gap-3", !s.nightly.enabled && "opacity-40")}>
            <label className="flex items-center gap-2 text-sm">
              <Clock className="size-4 text-muted-foreground" />
              <input type="time" value={s.nightly.time} disabled={!s.nightly.enabled} onChange={(e) => e.target.value && set("nightly", { ...s.nightly, time: e.target.value })}
                className="rounded-md border bg-background px-2 py-1 text-sm tabular-nums" />
            </label>
            <span className="text-xs text-muted-foreground">
              {lastNightly ? `Last nightly sync ${when(lastNightly, true)}` : "No nightly sync yet"}
            </span>
          </div>
        </Row>
      </Card>

      <DatabaseCard database={database} />
      <BackupsCard dir={database.backupDir} initial={database.backups} initialJob={database.job} />
      <SkillSnapshotsCard skills={skills} />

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

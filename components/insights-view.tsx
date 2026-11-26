"use client"

import Link from "next/link"
import { useRouter } from "next/navigation"
import { useEffect, useMemo, useState } from "react"
import { Check, ChevronRight, ExternalLink, FilePen, Lightbulb, Loader2, Play, RefreshCw, Wrench, X } from "lucide-react"
import { diffStats } from "@/components/skill-diff"
import { ApplyChanges } from "@/components/apply-changes"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible"
import { Markdown } from "@/components/markdown"
import type { AnalysisRun, Finding, Proposal } from "@/lib/queries"
import { cn } from "@/lib/utils"

type Props = {
  reset?: { resets_at: Date | string; utilization: number } | null
  stopBeforeReset?: boolean
  proposals: Proposal[]
  findings: Finding[]
  runs: AnalysisRun[]
  stats: { analyzed: number; pending: number; total_cost: number }
  initialTab?: string
}
type Tab = "updates" | "new" | "findings" | "apply"
type StatusFilter = "open" | "accepted" | "applied" | "dismissed" | "all"

const KIND_LABEL: Record<string, string> = {
  manual_follow_up: "You had to follow up",
  correction: "You corrected it",
  skill_failure: "Skill step failed",
  missing_instruction: "Missing instruction",
  outdated_instruction: "Outdated instruction",
  other: "Other",
}
const fmt = (d: Date | string | null) => (d ? new Date(d).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) : "")

function ConfidenceBadge({ level }: { level: string }) {
  return <Badge variant={level === "high" ? "default" : level === "medium" ? "secondary" : "outline"}>{level} confidence</Badge>
}

function StatusButtons({ type, id, status, onDone }: { type: "proposal" | "finding"; id: string; status: string; onDone: () => void }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const set = async (next: string) => {
    setBusy(true)
    setError(null)
    const r = await fetch("/api/insights", { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ type, id, status: next }) })
    setBusy(false)
    if (r.ok) onDone()
    else setError((await r.json().catch(() => ({}))).error ?? "Could not save.")
  }
  return (
    <div className="flex items-center gap-1.5">
      {status === "applied" ? (
        <Badge>applied</Badge>
      ) : status === "open" ? (
        <>
          <Button size="sm" variant="outline" className="h-7" disabled={busy} onClick={() => set("accepted")}><Check className="size-3.5" />Accept</Button>
          <Button size="sm" variant="ghost" className="h-7" disabled={busy} onClick={() => set("dismissed")}><X className="size-3.5" />Dismiss</Button>
        </>
      ) : (
        <>
          <Badge variant={status === "accepted" ? "default" : "outline"}>{status}</Badge>
          <Button size="sm" variant="ghost" className="h-7" disabled={busy} onClick={() => set("open")}>Reopen</Button>
        </>
      )}
      {error && <span className="text-xs text-destructive">{error}</span>}
    </div>
  )
}

function DiffStat({ added, removed }: { added: number; removed: number }) {
  const total = added + removed
  const greens = total ? Math.round((added / total) * 5) : 0
  return (
    <span className="inline-flex items-center gap-1.5 font-mono text-xs tabular-nums">
      <span className="text-emerald-700 dark:text-emerald-400">+{added}</span>
      <span className="text-red-700 dark:text-red-400">−{removed}</span>
      <span className="flex gap-px">
        {Array.from({ length: 5 }, (_, i) => (
          <span key={i} className={cn("size-2 rounded-[2px]", i < greens ? "bg-emerald-600 dark:bg-emerald-500" : total ? "bg-red-600 dark:bg-red-500" : "bg-muted")} />
        ))}
      </span>
    </span>
  )
}

function ProposalCard({ p }: { p: Proposal }) {
  const isNew = p.kind === "new_skill"
  const after = p.rebuilt_skill_md ?? (isNew ? p.draft : null)
  const before = p.status === "applied" ? (p.previous_skill_md ?? "") : isNew ? "" : (p.rebuilt_base_md ?? p.disk?.text ?? "")
  const stats = useMemo(() => (after ? diffStats(before, after) : null), [before, after])
  return (
    <Link
      href={`/insights/proposals/${p.proposal_id}`}
      className={cn("group flex items-center gap-4 rounded-xl border bg-card p-4 transition-colors hover:border-foreground/25 hover:bg-muted/40", p.status !== "open" && "opacity-80")}
    >
      <div className="min-w-0 flex-1 space-y-1.5">
        <div className="flex flex-wrap items-center gap-2">
          <code className="rounded bg-muted px-1.5 py-0.5 font-mono text-xs font-medium">{p.name}</code>
          {isNew && <Badge variant="outline" className="border-emerald-600/40 text-emerald-700 dark:text-emerald-400">new skill</Badge>}
          {p.status !== "open" && <Badge variant={p.status === "applied" ? "default" : "outline"}>{p.status}</Badge>}
          {stats ? <DiffStat {...stats} /> : <span className="text-xs text-muted-foreground">no diff yet</span>}
          <span className="text-xs text-muted-foreground">{p.confidence} confidence</span>
        </div>
        <h3 className="font-medium group-hover:underline">{p.title}</h3>
        <p className="line-clamp-2 text-sm text-muted-foreground">{isNew ? p.description : (p.rebuilt_summary ?? p.rationale)}</p>
      </div>
      <ChevronRight className="size-4 shrink-0 text-muted-foreground transition-transform group-hover:translate-x-0.5" />
    </Link>
  )
}

export function FindingCard({ f, onChange }: { f: Finding; onChange: () => void }) {
  return (
    <article className={cn("space-y-2 rounded-lg border bg-card p-3", f.status !== "open" && "opacity-70")}>
      <div className="flex flex-wrap items-start gap-2">
        <div className="min-w-0 flex-1 space-y-1">
          <div className="flex flex-wrap items-center gap-1.5">
            <Badge variant={f.kind === "manual_follow_up" || f.kind === "correction" ? "default" : "secondary"}>{KIND_LABEL[f.kind] ?? f.kind}</Badge>
            <ConfidenceBadge level={f.confidence} />
            <span className="text-xs text-muted-foreground">#{f.finding_id}</span>
          </div>
          <h4 className="text-sm font-medium">{f.title}</h4>
        </div>
        <StatusButtons type="finding" id={f.finding_id} status={f.status} onDone={onChange} />
      </div>
      {f.detail && <p className="text-sm text-muted-foreground">{f.detail}</p>}
      {f.evidence_quote && (
        <blockquote className="border-l-2 pl-3 text-sm italic">
          “{f.evidence_quote}”
          {f.evidence_event_id && (
            <Link href={`/s/${f.session_id}?focus=${f.evidence_event_id}`} className="ml-2 inline-flex items-center gap-1 text-xs not-italic text-muted-foreground underline underline-offset-4 hover:text-foreground">
              open in “{f.session_title}” <ExternalLink className="size-3" />
            </Link>
          )}
        </blockquote>
      )}
      {f.suggested_change && (
        <Collapsible>
          <CollapsibleTrigger className="text-xs font-medium text-muted-foreground hover:text-foreground hover:underline">Suggested change</CollapsibleTrigger>
          <CollapsibleContent>
            <div className="mt-1.5 rounded-md border bg-muted/30 p-3"><Markdown className="text-sm leading-6">{f.suggested_change}</Markdown></div>
          </CollapsibleContent>
        </Collapsible>
      )}
    </article>
  )
}

export function InsightsView({ proposals, findings, runs, stats, initialTab, reset, stopBeforeReset = false }: Props) {
  // Starts from Settings; on, the batch uses only what's left of the current 5-hour window.
  const [untilReset, setUntilReset] = useState(stopBeforeReset)
  const router = useRouter()
  const [tab, setTab] = useState<Tab>((["updates", "new", "findings", "apply"] as const).find((t) => t === initialTab) ?? "updates")
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("open")
  const [starting, setStarting] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const latest = runs[0]
  const running = latest?.status === "running"

  useEffect(() => {
    if (!running) return
    const t = setInterval(() => router.refresh(), 4000)
    return () => clearInterval(t)
  }, [running, router])

  const refresh = () => router.refresh()
  const start = async (action: "all" | "synthesize") => {
    setError(null)
    setStarting(action)
    const r = await fetch("/api/analysis", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ action, until_reset: untilReset && !!reset }) })
    if (!r.ok) setError((await r.json().catch(() => ({}))).error ?? "Could not start the analysis.")
    setTimeout(() => { setStarting(null); router.refresh() }, 1500)
  }

  const match = (status: string) => statusFilter === "all" || status === statusFilter
  const updates = proposals.filter((p) => p.kind === "skill_update" && match(p.status))
  const newSkills = proposals.filter((p) => p.kind === "new_skill" && match(p.status))
  const shownFindings = findings.filter((f) => match(f.status))
  const bySkill = useMemo(() => {
    const m = new Map<string, Finding[]>()
    shownFindings.forEach((f) => m.set(f.skill_name, [...(m.get(f.skill_name) ?? []), f]))
    return [...m].sort((a, b) => b[1].length - a[1].length)
  }, [shownFindings])

  const openCount = (kind: Tab) =>
    kind === "apply" ? proposals.filter((p) => p.status === "accepted").length :
    kind === "findings" ? findings.filter((f) => f.status === "open").length : proposals.filter((p) => p.status === "open" && p.kind === (kind === "new" ? "new_skill" : "skill_update")).length

  return (
    <div className="mx-auto w-full max-w-5xl space-y-6 px-4 py-6">
      <section className="space-y-3 rounded-xl border bg-card p-4">
        <div className="flex flex-wrap items-start gap-3">
          <div className="min-w-0 flex-1 basis-72 space-y-1">
            <h2 className="font-medium">Hindsight reviews your conversations to improve your skills</h2>
            <p className="text-sm text-muted-foreground">
              It looks for steps you had to do after a skill ran, corrections and failures that mean a skill should change, and workflows you repeat that deserve their own skill.
            </p>
          </div>
          <div className="flex shrink-0 flex-wrap gap-2">
            <Button size="sm" onClick={() => start("all")} disabled={running || !!starting || stats.pending === 0}>
              {starting === "all" ? <Loader2 className="size-3.5 animate-spin" /> : <Play className="size-3.5" />}
              Analyse {stats.pending} pending
            </Button>
            <Button size="sm" variant="outline" onClick={() => start("synthesize")} disabled={running || !!starting || stats.analyzed === 0}>
              {starting === "synthesize" ? <Loader2 className="size-3.5 animate-spin" /> : <RefreshCw className="size-3.5" />}
              Refresh proposals
            </Button>
            {reset && (
              <label className="flex w-full items-center justify-end gap-2 text-xs text-muted-foreground" title="Starts nothing new in the last 2 minutes and cuts calls still running 30 s before the reset; unfinished conversations stay pending.">
                <input type="checkbox" checked={untilReset} onChange={(e) => setUntilReset(e.target.checked)} />
                Stop before the 5-hour limit resets at {new Date(reset.resets_at).toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" })} ({Math.round(reset.utilization * 100)}% used)
              </label>
            )}
          </div>
        </div>
        <div className="flex flex-wrap gap-x-5 gap-y-1 text-sm text-muted-foreground">
          <span><span className="font-medium text-foreground tabular-nums">{stats.analyzed}</span> conversations analysed</span>
          <span><span className="font-medium text-foreground tabular-nums">{stats.pending}</span> waiting</span>
          <span><span className="font-medium text-foreground tabular-nums">${stats.total_cost.toFixed(2)}</span> spent so far (USD, as Claude Code reports it)</span>
          {latest && (
            <Link href={`/analysis/runs/${latest.run_id}`} className={cn("underline-offset-4 hover:text-foreground hover:underline", latest.status === "failed" && "text-destructive")}>
              {running ? <Loader2 className="mr-1 inline size-3.5 animate-spin" /> : null}
              Last run #{latest.run_id} ({latest.kind}) {latest.status}
              {latest.kind === "session" ? `, ${latest.sessions_done} done${latest.sessions_failed ? `, ${latest.sessions_failed} failed` : ""}` : ""} · {fmt(latest.started_at)}
              <span className="ml-1 font-medium text-foreground">{running ? "Watch live →" : "Details →"}</span>
            </Link>
          )}
        </div>
        {latest?.error && <p className="text-sm text-destructive">{latest.error.slice(0, 300)}</p>}
        {error && <p className="text-sm text-destructive">{error}</p>}
        <p className="text-xs text-muted-foreground">Analysing all pending conversations costs roughly $0.004 per 1,000 characters of transcript. A small chat is about $0.10, a long one about $1.</p>
      </section>

      <div className="flex flex-wrap items-center gap-2">
        {([["updates", "Skill updates", Wrench], ["new", "New skills", Lightbulb], ["findings", "Findings", Check], ["apply", "Apply changes", FilePen]] as const).map(([key, label, Icon]) => (
          <button
            key={key}
            onClick={() => setTab(key)}
            className={cn("inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-sm", tab === key ? "bg-foreground text-background" : "text-muted-foreground hover:bg-muted")}
          >
            <Icon className="size-3.5" />{label}<span className="tabular-nums opacity-70">{openCount(key)}</span>
          </button>
        ))}
        <select id="insights-status" hidden={tab === "apply"} className="ml-auto h-8 rounded-md border bg-background px-2 text-sm" value={statusFilter} onChange={(e) => setStatusFilter(e.target.value as StatusFilter)}>
          <option value="open">Open</option>
          <option value="accepted">Accepted</option>
          <option value="applied">Applied</option>
          <option value="dismissed">Dismissed</option>
          <option value="all">All</option>
        </select>
      </div>

      {tab === "updates" && (
        <div className="space-y-2">
          {updates.map((p) => <ProposalCard key={p.proposal_id} p={p} />)}
          {updates.length === 0 && <p className="py-10 text-center text-sm text-muted-foreground">No {statusFilter === "all" ? "" : statusFilter} skill updates. Run “Refresh proposals” after analysing conversations.</p>}
        </div>
      )}
      {tab === "new" && (
        <div className="space-y-2">
          {newSkills.map((p) => <ProposalCard key={p.proposal_id} p={p} />)}
          {newSkills.length === 0 && <p className="py-10 text-center text-sm text-muted-foreground">No {statusFilter === "all" ? "" : statusFilter} new-skill proposals. A workflow needs to repeat in at least two conversations to show up here.</p>}
        </div>
      )}
      {tab === "apply" && <ApplyChanges proposals={proposals} onChange={refresh} />}
      {tab === "findings" && (
        <div className="space-y-6">
          {bySkill.map(([skill, items]) => (
            <section key={skill} className="space-y-2">
              <h3 className="flex items-center gap-2 text-sm font-medium"><code className="font-mono">{skill}</code><span className="text-muted-foreground">{items.length}</span></h3>
              {items.map((f) => <FindingCard key={f.finding_id} f={f} onChange={refresh} />)}
            </section>
          ))}
          {bySkill.length === 0 && <p className="py-10 text-center text-sm text-muted-foreground">No {statusFilter === "all" ? "" : statusFilter} findings.</p>}
        </div>
      )}
    </div>
  )
}

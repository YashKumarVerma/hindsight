"use client"

import Link from "next/link"
import { useRouter } from "next/navigation"
import { useEffect, useMemo, useState } from "react"
import { Check, ChevronRight, Copy, ExternalLink, FileDiff, FilePen, Lightbulb, Loader2, Play, RefreshCw, Wrench, X } from "lucide-react"
import { SkillDiff, diffStats } from "@/components/skill-diff"
import { ApplyChanges } from "@/components/apply-changes"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible"
import { Markdown } from "@/components/markdown"
import type { AnalysisRun, Finding, Proposal } from "@/lib/queries"
import { cn } from "@/lib/utils"

type Props = {
  proposals: Proposal[]
  findings: Finding[]
  runs: AnalysisRun[]
  stats: { analyzed: number; pending: number; total_cost: number }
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

function CopyButton({ text }: { text: string }) {
  const [copied, setCopied] = useState(false)
  return (
    <Button
      size="sm"
      variant="ghost"
      className="h-7"
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(text)
          setCopied(true)
          setTimeout(() => setCopied(false), 1500)
        } catch {
          setCopied(false)
        }
      }}
    >
      {copied ? <Check className="size-3.5" /> : <Copy className="size-3.5" />}
      {copied ? "Copied" : "Copy"}
    </Button>
  )
}

const home = (p: string) => p.replace(/^\/Users\/[^/]+/, "~")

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

function ProposalCard({ p, findingsById, onChange }: { p: Proposal; findingsById: Map<string, Finding>; onChange: () => void }) {
  const linked = p.finding_ids.map((id) => findingsById.get(id)).filter(Boolean) as Finding[]
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const isNew = p.kind === "new_skill"
  const applied = p.status === "applied"
  const after = p.rebuilt_skill_md ?? (isNew ? p.draft : null)
  const before = applied ? (p.previous_skill_md ?? "") : isNew ? "" : (p.rebuilt_base_md ?? p.disk?.text ?? "")
  const stats = useMemo(() => (after ? diffStats(before, after) : null), [before, after])
  const stale = !isNew && !applied && !!p.rebuilt_base_sha && !!p.disk?.sha && p.disk.sha !== p.rebuilt_base_sha
  const missing = !isNew && !applied && p.disk?.text == null
  const path = home(p.applied_path ?? p.disk?.realPath ?? `~/.claude/skills/${p.name}/SKILL.md`)

  async function generate() {
    setBusy(true)
    setError(null)
    const r = await fetch("/api/skills", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ action: "rebuild", proposal_id: p.proposal_id }) })
    setBusy(false)
    if (r.ok) onChange()
    else setError((await r.json().catch(() => ({}))).error ?? "Could not build the diff.")
  }

  return (
    <article className={cn("rounded-xl border bg-card", p.status !== "open" && !open && "opacity-75")}>
      <div className="flex flex-wrap items-start gap-2 p-4">
        <button className="group min-w-0 flex-1 basis-72 space-y-1 text-left" onClick={() => setOpen(!open)} aria-expanded={open}>
          <div className="flex flex-wrap items-center gap-2">
            <ChevronRight className={cn("size-4 shrink-0 text-muted-foreground transition-transform", open && "rotate-90")} />
            <code className="rounded bg-muted px-1.5 py-0.5 font-mono text-sm font-medium">{p.name}</code>
            {isNew && <Badge variant="outline" className="border-emerald-600/40 text-emerald-700 dark:text-emerald-400">new skill</Badge>}
            <ConfidenceBadge level={p.confidence} />
            {stats ? <DiffStat {...stats} /> : <span className="text-xs text-muted-foreground">no diff yet</span>}
            <span className="text-xs text-muted-foreground">
              {isNew ? `seen in ${p.occurrence_count} conversations` : `${linked.length} findings from ${p.occurrence_count} conversation${p.occurrence_count === 1 ? "" : "s"}`}
            </span>
          </div>
          <h3 className="pl-6 font-medium group-hover:underline">{p.title}</h3>
          <p className="pl-6 text-sm text-muted-foreground">{isNew ? p.description : (p.rebuilt_summary ?? p.rationale)}</p>
        </button>
        <StatusButtons type="proposal" id={p.proposal_id} status={p.status} onDone={onChange} />
      </div>

      {open && (
        <div className="space-y-3 border-t px-4 pt-3 pb-4">
          {after ? (
            <>
              {stale && <p className="text-sm text-amber-700 dark:text-amber-400">SKILL.md changed after this diff was built. It shows the change against the older file; rebuild to diff against today&apos;s.</p>}
              <SkillDiff before={before} after={after} path={path} />
            </>
          ) : (
            <div className="flex flex-wrap items-center gap-3 rounded-lg border border-dashed p-3 text-sm">
              <span className="min-w-0 flex-1 text-muted-foreground">
                {missing ? "This skill isn't in ~/.claude/skills (it may come from a plugin), so there's no file to diff against." : "Claude merges these edits into your current SKILL.md to show the exact diff. One call, usually $0.05 to $0.30."}
              </span>
              {!missing && (
                <Button size="sm" variant="outline" className="h-7" onClick={generate} disabled={busy}>
                  {busy ? <Loader2 className="size-3.5 animate-spin" /> : <FileDiff className="size-3.5" />}{busy ? "Building the diff…" : "Show diff"}
                </Button>
              )}
            </div>
          )}
          {(stale || (after && !isNew && !applied)) && !busy && (
            <button className="text-xs text-muted-foreground underline-offset-4 hover:text-foreground hover:underline" onClick={generate}>Rebuild the diff</button>
          )}
          {error && <p className="text-sm text-destructive">{error}</p>}
          {p.rationale && (
            <div className="text-sm"><span className="font-medium">Why: </span>{p.rationale}</div>
          )}
          {!isNew && p.draft && (
            <Collapsible>
              <div className="flex items-center justify-between">
                <CollapsibleTrigger className="text-sm text-muted-foreground hover:text-foreground hover:underline">Edit instructions from the analysis</CollapsibleTrigger>
                <CopyButton text={p.draft} />
              </div>
              <CollapsibleContent>
                <div className="mt-2 max-h-[24rem] overflow-auto rounded-lg border bg-muted/30 p-4">
                  <Markdown className="text-sm leading-6">{p.draft}</Markdown>
                </div>
              </CollapsibleContent>
            </Collapsible>
          )}
          {linked.length > 0 && (
            <Collapsible>
              <CollapsibleTrigger className="text-sm text-muted-foreground hover:text-foreground hover:underline">Based on {linked.length} findings</CollapsibleTrigger>
              <CollapsibleContent>
                <ul className="mt-2 space-y-1.5 text-sm">
                  {linked.map((f) => (
                    <li key={f.finding_id} className="flex gap-2">
                      <span className="text-muted-foreground">#{f.finding_id}</span>
                      <span className="min-w-0 flex-1">{f.title}</span>
                      {f.evidence_event_id && (
                        <Link className="shrink-0 text-xs text-muted-foreground underline underline-offset-4 hover:text-foreground" href={`/s/${f.session_id}?focus=${f.evidence_event_id}`}>evidence</Link>
                      )}
                    </li>
                  ))}
                </ul>
              </CollapsibleContent>
            </Collapsible>
          )}
          {isNew && p.evidence.length > 0 && (
            <div className="flex flex-wrap gap-1.5">
              {p.evidence.map((e) => (
                <Link key={e.session_id} href={`/s/${e.session_id}`} title={e.note}>
                  <Badge variant="outline" className="max-w-72 hover:bg-muted"><span className="truncate">{e.title ?? e.session_id.slice(0, 8)}</span></Badge>
                </Link>
              ))}
            </div>
          )}
        </div>
      )}
    </article>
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

export function InsightsView({ proposals, findings, runs, stats }: Props) {
  const router = useRouter()
  const [tab, setTab] = useState<Tab>("updates")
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
    const r = await fetch("/api/analysis", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ action }) })
    if (!r.ok) setError((await r.json().catch(() => ({}))).error ?? "Could not start the analysis.")
    setTimeout(() => { setStarting(null); router.refresh() }, 1500)
  }

  const findingsById = useMemo(() => new Map(findings.map((f) => [f.finding_id, f])), [findings])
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
          </div>
        </div>
        <div className="flex flex-wrap gap-x-5 gap-y-1 text-sm text-muted-foreground">
          <span><span className="font-medium text-foreground tabular-nums">{stats.analyzed}</span> conversations analysed</span>
          <span><span className="font-medium text-foreground tabular-nums">{stats.pending}</span> waiting</span>
          <span><span className="font-medium text-foreground tabular-nums">${stats.total_cost.toFixed(2)}</span> spent so far (USD, as Claude Code reports it)</span>
          {latest && (
            <span className={cn(latest.status === "failed" && "text-destructive")}>
              {running ? <Loader2 className="mr-1 inline size-3.5 animate-spin" /> : null}
              Last run #{latest.run_id} ({latest.kind}) {latest.status}
              {latest.kind === "session" ? `, ${latest.sessions_done} done${latest.sessions_failed ? `, ${latest.sessions_failed} failed` : ""}` : ""} · {fmt(latest.started_at)}
            </span>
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
        <div className="space-y-4">
          {updates.map((p) => <ProposalCard key={p.proposal_id} p={p} findingsById={findingsById} onChange={refresh} />)}
          {updates.length === 0 && <p className="py-10 text-center text-sm text-muted-foreground">No {statusFilter === "all" ? "" : statusFilter} skill updates. Run “Refresh proposals” after analysing conversations.</p>}
        </div>
      )}
      {tab === "new" && (
        <div className="space-y-4">
          {newSkills.map((p) => <ProposalCard key={p.proposal_id} p={p} findingsById={findingsById} onChange={refresh} />)}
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

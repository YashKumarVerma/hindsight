"use client"

import Link from "next/link"
import { useRouter } from "next/navigation"
import { useMemo, useState } from "react"
import { ArrowDown, ArrowUp, CircleCheck, CircleDashed, GitFork, GitPullRequest, ShieldAlert } from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { Input } from "@/components/ui/input"
import type { DashboardRow } from "@/lib/queries"
import { AnalyseButton } from "@/components/analyse-button"
import { SelectionBar } from "@/components/selection-bar"
import { cn } from "@/lib/utils"

type SortKey = "title" | "is_analyzed" | "ended_at" | "duration" | "prompts" | "replies" | "tool_calls" | "subagents" | "output_tokens" | "cost_usd"
const RANGES = { all: "All time", "7": "Last 7 days", "30": "Last 30 days", "90": "Last 90 days" } as const

const n = (v: number | null | undefined) => (v == null ? "—" : Math.round(v).toLocaleString("en-IN"))
const durationMin = (r: DashboardRow) =>
  r.started_at && r.ended_at ? (new Date(r.ended_at).getTime() - new Date(r.started_at).getTime()) / 60000 : null
const fmtDuration = (m: number | null) => (m == null ? "—" : m < 60 ? `${Math.round(m)} min` : `${Math.floor(m / 60)} h ${Math.round(m % 60)} m`)
const fmtDate = (d: Date | null) =>
  d ? new Date(d).toLocaleString("en-IN", { day: "numeric", month: "short", year: "2-digit", hour: "2-digit", minute: "2-digit" }) : "—"

const value = (r: DashboardRow, k: SortKey): number | string => {
  if (k === "title") return r.title.toLowerCase()
  if (k === "is_analyzed") return r.is_analyzed ? 1 : 0
  if (k === "ended_at") return r.ended_at ? new Date(r.ended_at).getTime() : 0
  if (k === "duration") return durationMin(r) ?? -1
  return (r[k] as number | null) ?? -1
}

type Sort = { key: SortKey; desc: boolean }

function Th({ k, sort, onSort, children, className }: { k: SortKey; sort: Sort; onSort: (s: Sort) => void; children: React.ReactNode; className?: string }) {
  return (
    <th className={cn("px-3 py-2 font-medium whitespace-nowrap", className)}>
      <button
        className={cn("inline-flex items-center gap-1 hover:text-foreground", sort.key === k && "text-foreground")}
        onClick={() => onSort({ key: k, desc: sort.key === k ? !sort.desc : k !== "title" })}
      >
        {children}
        {sort.key === k && (sort.desc ? <ArrowDown className="size-3" /> : <ArrowUp className="size-3" />)}
      </button>
    </th>
  )
}

export function DashboardTable({ rows, avgCost }: { rows: DashboardRow[]; avgCost: number | null }) {
  const router = useRouter()
  const [query, setQuery] = useState("")
  const [project, setProject] = useState("all")
  const [range, setRange] = useState<keyof typeof RANGES>("all")
  const [analysis, setAnalysis] = useState<"all" | "yes" | "no" | "blocked">("all")
  const [sort, setSort] = useState<Sort>({ key: "ended_at", desc: true })
  const [now] = useState(() => Date.now())
  const [picked, setPicked] = useState<Set<string>>(() => new Set())
  const [starting, setStarting] = useState(false)
  const [startError, setStartError] = useState<string | null>(null)
  const toggle = (id: string) => setPicked((p) => { const n = new Set(p); if (n.has(id)) n.delete(id); else n.add(id); return n })
  async function analysePicked() {
    setStarting(true)
    setStartError(null)
    const r = await fetch("/api/analysis", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ action: "sessions", session_ids: [...picked] }) })
    const body = await r.json().catch(() => ({}))
    setStarting(false)
    if (r.ok) return router.push(`/analysis/runs/${body.run_id}`)
    if (r.status === 409 && body.run_id) return setStartError(`${body.error} Stop it or wait for it to finish (run #${body.run_id}).`)
    setStartError(body.error ?? "Could not start the analysis.")
  }

  const projects = useMemo(() => {
    const counts = new Map<string, number>()
    rows.forEach((r) => counts.set(r.project, (counts.get(r.project) ?? 0) + 1))
    return [...counts].sort((a, b) => b[1] - a[1])
  }, [rows])

  const filtered = useMemo(() => {
    const needle = query.trim().toLowerCase()
    const cutoff = range === "all" ? 0 : now - Number(range) * 86_400_000
    const out = rows.filter(
      (r) =>
        (project === "all" || r.project === project) &&
        (analysis === "all" || (analysis === "blocked" ? !!r.analysis_blocked : r.is_analyzed === (analysis === "yes"))) &&
        (!cutoff || (r.ended_at && new Date(r.ended_at).getTime() >= cutoff)) &&
        (!needle || `${r.title} ${r.project} ${r.git_branch ?? ""} ${(r.skills ?? []).join(" ")}`.toLowerCase().includes(needle)),
    )
    return out.sort((a, b) => {
      const x = value(a, sort.key), y = value(b, sort.key)
      return (x < y ? -1 : x > y ? 1 : 0) * (sort.desc ? -1 : 1)
    })
  }, [rows, query, project, range, analysis, sort, now])

  const totals = useMemo(
    () => ({
      conversations: filtered.length,
      prompts: filtered.reduce((a, r) => a + r.prompts, 0),
      tool_calls: filtered.reduce((a, r) => a + r.tool_calls, 0),
      output_tokens: filtered.reduce((a, r) => a + (r.output_tokens ?? 0), 0),
      cost: filtered.reduce((a, r) => a + (r.cost_usd ?? 0), 0),
    }),
    [filtered],
  )

  const filtersOn = query || project !== "all" || range !== "all" || analysis !== "all"
  const analyzedCount = rows.filter((r) => r.is_analyzed).length
  const blockedCount = rows.filter((r) => r.analysis_blocked).length
  const select = "h-9 rounded-md border bg-background px-2.5 text-sm"

  return (
    <div className="mx-auto w-full max-w-[96rem] space-y-5 px-4 py-6 sm:px-6 lg:px-10">
      <div className="grid grid-cols-2 gap-3 md:grid-cols-5">
        {[
          ["Conversations", n(totals.conversations)],
          ["Prompts you typed", n(totals.prompts)],
          ["Tool calls", n(totals.tool_calls)],
          ["Output tokens", n(totals.output_tokens)],
          ["Cost (USD, as recorded)", `$${totals.cost.toFixed(2)}`],
        ].map(([label, v]) => (
          <div key={label} className="rounded-xl border bg-card p-4">
            <div className="text-xl font-semibold tabular-nums">{v}</div>
            <div className="text-xs text-muted-foreground">{label}</div>
          </div>
        ))}
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <Input id="dash-search" className="w-full max-w-xs" placeholder="Filter by title, project, branch or skill" value={query} onChange={(e) => setQuery(e.target.value)} />
        <select id="dash-project" className={select} value={project} onChange={(e) => setProject(e.target.value)}>
          <option value="all">All projects ({rows.length})</option>
          {projects.map(([p, c]) => <option key={p} value={p}>{p} ({c})</option>)}
        </select>
        <select id="dash-range" className={select} value={range} onChange={(e) => setRange(e.target.value as keyof typeof RANGES)}>
          {Object.entries(RANGES).map(([k, label]) => <option key={k} value={k}>{label}</option>)}
        </select>
        <select id="dash-analysis" className={select} value={analysis} onChange={(e) => setAnalysis(e.target.value as "all" | "yes" | "no" | "blocked")}>
          <option value="all">Analysed or not</option>
          <option value="yes">Analysed ({analyzedCount})</option>
          <option value="no">Not analysed ({rows.length - analyzedCount})</option>
          {blockedCount > 0 && <option value="blocked">Blocked ({blockedCount})</option>}
        </select>
        {filtersOn && (
          <button className="text-sm text-muted-foreground underline underline-offset-4 hover:text-foreground" onClick={() => { setQuery(""); setProject("all"); setRange("all"); setAnalysis("all") }}>
            Clear filters
          </button>
        )}
        <span className="ml-auto text-sm text-muted-foreground">{filtered.length} of {rows.length} conversations</span>
      </div>

      <div className="overflow-x-auto rounded-xl border">
        <table className="w-full text-sm">
          <thead className="bg-muted/50 text-left text-xs text-muted-foreground">
            <tr>
              <th className="w-8 py-2 pl-3">
                <input type="checkbox" aria-label="Select all shown" className="size-4 cursor-pointer align-middle accent-foreground"
                  checked={filtered.length > 0 && filtered.every((r) => picked.has(r.id))}
                  ref={(el) => { if (el) el.indeterminate = filtered.some((r) => picked.has(r.id)) && !filtered.every((r) => picked.has(r.id)) }}
                  onChange={(e) => setPicked((p) => { const n = new Set(p); filtered.forEach((r) => (e.target.checked ? n.add(r.id) : n.delete(r.id))); return n })} />
              </th>
              <Th sort={sort} onSort={setSort} k="title">Conversation</Th>
              <Th sort={sort} onSort={setSort} k="is_analyzed">Analysed</Th>
              <Th sort={sort} onSort={setSort} k="ended_at">Last activity</Th>
              <Th sort={sort} onSort={setSort} k="duration">Duration</Th>
              <Th sort={sort} onSort={setSort} k="prompts" className="text-right">Prompts</Th>
              <Th sort={sort} onSort={setSort} k="replies" className="text-right">Replies</Th>
              <Th sort={sort} onSort={setSort} k="tool_calls" className="text-right">Tool calls</Th>
              <Th sort={sort} onSort={setSort} k="subagents" className="text-right">Subagents</Th>
              <th className="px-3 py-2 font-medium">Skills</th>
              <Th sort={sort} onSort={setSort} k="output_tokens" className="text-right">Output tokens</Th>
              <Th sort={sort} onSort={setSort} k="cost_usd" className="text-right">Cost</Th>
              <th className="px-3 py-2 font-medium"><span className="sr-only">Actions</span></th>
            </tr>
          </thead>
          <tbody className="tabular-nums">
            {filtered.map((r) => (
              <tr key={r.id} className={cn("cursor-pointer border-t align-top hover:bg-muted/40", picked.has(r.id) && "bg-muted/50")} onClick={() => router.push(`/s/${r.id}`)}>
                <td className="py-2.5 pl-3" onClick={(e) => e.stopPropagation()}>
                  {r.prompts > 0 && <input type="checkbox" aria-label={`Select ${r.title}`} className="size-4 cursor-pointer align-middle accent-foreground" checked={picked.has(r.id)} onChange={() => toggle(r.id)} />}
                </td>
                <td className="max-w-[22rem] px-3 py-2.5">
                  <Link href={`/s/${r.id}`} className="line-clamp-2 font-medium hover:underline" onClick={(e) => e.stopPropagation()}>{r.title}</Link>
                  <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-muted-foreground">
                    <span>{r.project}</span>
                    {r.git_branch && <span className="max-w-48 truncate font-mono">{r.git_branch}</span>}
                    {r.forked && <span className="inline-flex items-center gap-0.5"><GitFork className="size-3" />fork</span>}
                    {r.prs > 0 && <span className="inline-flex items-center gap-0.5"><GitPullRequest className="size-3" />{r.prs}</span>}
                    {(r.models ?? []).map((m) => <span key={m}>{m.replace("claude-", "")}</span>)}
                  </div>
                </td>
                <td className="px-3 py-2.5 whitespace-nowrap" title={r.analysis_blocked ? `Claude's safeguards refused to analyse this (${r.analysis_blocked}). Batch runs skip it; Re-analyse retries.` : r.analyzed_at ? `Analysed ${fmtDate(r.analyzed_at)}` : "Not analysed yet"}>
                  {r.analysis_blocked ? (
                    <span className="inline-flex items-center gap-1 text-amber-700 dark:text-amber-400"><ShieldAlert className="size-3.5" />Blocked</span>
                  ) : r.is_analyzed ? (
                    <span className="inline-flex items-center gap-1 text-emerald-700 dark:text-emerald-400"><CircleCheck className="size-3.5" />Yes</span>
                  ) : (
                    <span className="inline-flex items-center gap-1 text-muted-foreground"><CircleDashed className="size-3.5" />No</span>
                  )}
                </td>
                <td className="px-3 py-2.5 whitespace-nowrap">{fmtDate(r.ended_at)}</td>
                <td className="px-3 py-2.5 whitespace-nowrap">{fmtDuration(durationMin(r))}</td>
                <td className="px-3 py-2.5 text-right">{n(r.prompts)}</td>
                <td className="px-3 py-2.5 text-right">{n(r.replies)}</td>
                <td className="px-3 py-2.5 text-right whitespace-nowrap">
                  {n(r.tool_calls)}
                  {r.tool_errors > 0 && <div className="text-xs text-destructive">{r.tool_errors} failed</div>}
                </td>
                <td className="px-3 py-2.5 text-right">{r.subagents || "—"}</td>
                <td className="px-3 py-2.5">
                  <div className="flex max-w-56 flex-wrap gap-1">
                    {(r.skills ?? []).slice(0, 3).map((s) => <Badge key={s} variant="secondary">{s}</Badge>)}
                    {(r.skills?.length ?? 0) > 3 && <Badge variant="outline">+{r.skills!.length - 3}</Badge>}
                  </div>
                </td>
                <td className="px-3 py-2.5 text-right">{n(r.output_tokens)}</td>
                <td className="px-3 py-2.5 text-right">{r.cost_usd == null ? "—" : `$${r.cost_usd.toFixed(2)}`}</td>
                <td className="px-2 py-2">{r.prompts > 0 && <AnalyseButton sessionId={r.id} analysed={r.is_analyzed} compact />}</td>
              </tr>
            ))}
            {filtered.length === 0 && (
              <tr><td colSpan={13} className="px-3 py-10 text-center text-muted-foreground">No conversations match these filters.</td></tr>
            )}
          </tbody>
        </table>
      </div>
      <SelectionBar count={picked.size} noun="conversation" action={`Analyse ${picked.size}`} busy={starting} error={startError}
        detail={avgCost ? `about $${(avgCost * picked.size).toFixed(2)} at $${avgCost.toFixed(2)} each; your usage limits apply` : "your usage limits apply"}
        onRun={analysePicked} onClear={() => { setPicked(new Set()); setStartError(null) }} />
    </div>
  )
}

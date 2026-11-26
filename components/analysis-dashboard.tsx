"use client"

import Link from "next/link"
import { useRouter } from "next/navigation"
import { useEffect, useMemo } from "react"
import { ChevronRight, Loader2 } from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible"
import type { AnalysisCall, AnalysisRunRow } from "@/lib/queries"
import { cn } from "@/lib/utils"

type Props = Awaited<ReturnType<typeof import("@/lib/queries").getAnalysisDashboard>>

const n = (v: number | null | undefined) => (v == null ? "—" : Math.round(v).toLocaleString("en-IN"))
const compact = (v: number | null | undefined) =>
  v == null ? "—" : v >= 1e7 ? `${(v / 1e7).toFixed(2)} Cr` : v >= 1e5 ? `${(v / 1e5).toFixed(1)} L` : Math.round(v).toLocaleString("en-IN")
const usd = (v: number | null | undefined, digits = 2) => (v == null ? "—" : `$${v.toFixed(digits)}`)
const secs = (s: number | null | undefined) => (s == null ? "—" : s < 60 ? `${s.toFixed(0)} s` : `${Math.floor(s / 60)} m ${Math.round(s % 60)} s`)
const fmt = (d: Date | string | null) => (d ? new Date(d).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) : "—")
const statusVariant = (s: string) => (s === "success" || s === "stopped" ? "secondary" : s === "running" ? "outline" : "destructive") as "secondary" | "outline" | "destructive"

function Tile({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <div className="rounded-xl border bg-card p-4">
      <div className="text-xl font-semibold tabular-nums">{value}</div>
      <div className="text-xs text-muted-foreground">{label}</div>
      {sub && <div className="mt-1 text-xs text-muted-foreground">{sub}</div>}
    </div>
  )
}

// What each run and call is about, by kind; tool designs name their Bash pattern and link to it.
const RUN_LABEL: Record<string, string> = { session: "Conversations", synthesis: "Synthesis", rebuild: "Diff rebuild", tool: "Tool design" }
const runUnit = (r: AnalysisRunRow) =>
  r.kind === "session" ? { value: `${r.ok}${r.failed ? ` + ${r.failed} failed` : ""}`, unit: "conversations" }
  : r.kind === "rebuild" ? { value: String(r.ok), unit: r.ok === 1 ? "diff" : "diffs" }
  : r.kind === "tool" ? { value: r.ok ? "1" : "—", unit: "design" }
  : { value: "—", unit: "proposals below" }
const patternHref = (p: string) => `/tools/pattern?p=${encodeURIComponent(p)}`

function CallSubject({ c }: { c: AnalysisCall }) {
  if (c.kind === "synthesis") return <span className="text-muted-foreground">Synthesis across all analysed conversations</span>
  if (c.kind === "rebuild") return <span className="text-muted-foreground">Rebuilding a skill diff (run #{c.run_id})</span>
  if (c.kind === "tool") return <span className="text-muted-foreground">Tool design for {c.subject ? <Link href={patternHref(c.subject)} className="font-mono text-foreground hover:underline">{c.subject}</Link> : "a Bash pattern"}</span>
  return c.session_id ? <Link href={`/s/${c.session_id}`} className="line-clamp-1 hover:underline">{c.title ?? c.session_id.slice(0, 8)}</Link> : <>—</>
}

export function CallsTable({ calls }: { calls: AnalysisCall[] }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm">
        <thead className="text-left text-xs text-muted-foreground">
          <tr>
            {["Conversation", "Status", "Prompt", "Input tokens", "Cache read", "Output tokens", "Cost", "Took", "Result"].map((h) => (
              <th key={h} className={cn("px-3 py-1.5 font-medium whitespace-nowrap", h !== "Conversation" && h !== "Status" && h !== "Result" && "text-right")}>{h}</th>
            ))}
          </tr>
        </thead>
        <tbody className="tabular-nums">
          {calls.map((c) => (
            <tr key={c.call_id} className="border-t align-top">
              <td className="max-w-80 px-3 py-1.5">
                <CallSubject c={c} />
                {c.error && <div className="mt-0.5 line-clamp-2 text-xs text-destructive">{c.error}</div>}
              </td>
              <td className="px-3 py-1.5"><Badge variant={statusVariant(c.status)}>{c.status}</Badge></td>
              <td className="px-3 py-1.5 text-right whitespace-nowrap">{c.prompt_chars == null ? "—" : `${Math.round(c.prompt_chars / 1000)}k chars`}</td>
              <td className="px-3 py-1.5 text-right">{n(c.input_total)}</td>
              <td className="px-3 py-1.5 text-right">{n(c.cache_read)}</td>
              <td className="px-3 py-1.5 text-right whitespace-nowrap">
                {n(c.output_tokens)}
                {!!c.thinking_tokens && <div className="text-xs text-muted-foreground">{n(c.thinking_tokens)} thinking</div>}
              </td>
              <td className="px-3 py-1.5 text-right">{usd(c.cost_usd, 3)}</td>
              <td className="px-3 py-1.5 text-right">{secs(c.duration_ms == null ? null : c.duration_ms / 1000)}</td>
              <td className="px-3 py-1.5 whitespace-nowrap text-muted-foreground">
                {c.status !== "success" ? "" : c.kind === "synthesis" ? `${c.proposals ?? 0} proposals` : c.kind === "tool" ? "1 tool proposal" : c.kind === "rebuild" ? "diff rebuilt" : `${c.findings ?? 0} findings · ${c.workflows ?? 0} workflows`}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

function RunRow({ run, calls }: { run: AnalysisRunRow; calls: AnalysisCall[] }) {
  return (
    <Collapsible className="rounded-lg border bg-card">
      <CollapsibleTrigger className="group grid w-full grid-cols-[auto_1fr_auto] items-center gap-3 px-3 py-2.5 text-left text-sm hover:bg-muted/40 md:grid-cols-[auto_minmax(0,1.4fr)_repeat(5,minmax(0,1fr))]">
        <ChevronRight className="size-4 text-muted-foreground transition-transform group-data-[panel-open]:rotate-90" />
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <span className="font-medium">#{run.run_id}</span>
            <span className="whitespace-nowrap">{RUN_LABEL[run.kind] ?? run.kind}</span>
            <Badge variant={statusVariant(run.status)}>
              {run.status === "running" && <Loader2 className="size-3 animate-spin" />}{run.status}
            </Badge>
          </div>
          <div className="truncate text-xs text-muted-foreground">
            {run.kind === "tool" && run.subject && <><code className="font-mono text-foreground">{run.subject}</code> · </>}{fmt(run.started_at)} · {run.model}
          </div>
        </div>
        <div className="hidden text-right tabular-nums md:block">
          <div>{runUnit(run).value}</div>
          <div className="text-xs text-muted-foreground">{runUnit(run).unit}</div>
        </div>
        <div className="hidden text-right tabular-nums md:block"><div>{compact(run.input_total)}</div><div className="text-xs text-muted-foreground">input tokens</div></div>
        <div className="hidden text-right tabular-nums md:block"><div>{compact(run.output_tokens)}</div><div className="text-xs text-muted-foreground">output tokens</div></div>
        <div className="hidden text-right tabular-nums md:block"><div>{secs(run.seconds)}</div><div className="text-xs text-muted-foreground">took</div></div>
        <div className="text-right tabular-nums"><div className="font-medium">{usd(run.cost_usd, 3)}</div><div className="text-xs text-muted-foreground">cost</div></div>
      </CollapsibleTrigger>
      <CollapsibleContent className="border-t py-2">
        <div className="flex gap-4 px-3 pb-2 text-sm">
          <Link href={`/analysis/runs/${run.run_id}`} className="underline underline-offset-4 hover:text-foreground">Open run page</Link>
          {run.kind === "tool" && run.subject && <Link href={patternHref(run.subject)} className="underline underline-offset-4 hover:text-foreground">Open the designed tool</Link>}
        </div>
        {run.error && <p className="px-3 pb-2 text-sm text-destructive">{run.error.slice(0, 500)}</p>}
        {calls.length ? <CallsTable calls={calls} /> : <p className="px-3 py-2 text-sm text-muted-foreground">No calls recorded for this run.</p>}
      </CollapsibleContent>
    </Collapsible>
  )
}

export function AnalysisDashboard({ totals, daily, runs, calls, priciest, estimate }: Props) {
  const router = useRouter()
  const running = runs.some((r) => r.status === "running")
  useEffect(() => {
    if (!running) return
    const t = setInterval(() => router.refresh(), 4000)
    return () => clearInterval(t)
  }, [running, router])

  const callsByRun = useMemo(() => {
    const m = new Map<number, AnalysisCall[]>()
    calls.forEach((c) => m.set(c.run_id, [...(m.get(c.run_id) ?? []), c]))
    return m
  }, [calls])
  const maxDay = Math.max(0.0001, ...daily.map((d) => d.cost_usd))
  const cacheShare = totals.input_total ? Math.round((totals.cache_read / totals.input_total) * 100) : 0

  return (
    <div className="mx-auto w-full max-w-6xl space-y-6 px-4 py-6">
      <div className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
        <span>Every headless Claude call the analyser made: one per conversation analysed, synthesis, diff rebuild and tool design.</span>
        <Link href="/insights" className="ml-auto underline underline-offset-4 hover:text-foreground">Go to Insights to run an analysis</Link>
      </div>

      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <Tile label="Spent (USD, as Claude Code reports it)" value={usd(totals.cost_usd)} sub={`${usd(totals.avg_session_cost, 3)} per conversation on average`} />
        <Tile label="Input tokens" value={compact(totals.input_total)} sub={`${cacheShare}% served from cache`} />
        <Tile label="Output tokens" value={compact(totals.output_tokens)} sub={totals.thinking_tokens ? `${compact(totals.thinking_tokens)} of them thinking` : undefined} />
        <Tile label="Calls" value={n(totals.calls)} sub={`${totals.runs} runs${totals.failed ? ` · ${totals.failed} failed` : ""}`} />
        <Tile label="Conversations analysed" value={n(totals.analyzed)} sub={`${totals.pending} waiting`} />
        <Tile label="Average time per conversation" value={secs(totals.avg_session_seconds)} />
        <Tile
          label="Estimated cost to finish"
          value={estimate.chars && estimate.rate ? usd(estimate.chars * estimate.rate) : "—"}
          sub={estimate.chars ? `${totals.pending} conversations, ~${compact(estimate.chars / 1000)}k chars at ${usd((estimate.rate ?? 0) * 1000, 4)} per 1k so far` : `${totals.pending} conversations waiting`}
        />
        <Tile label="Calls without token counts" value={n(totals.untracked)} sub="made before token tracking was added" />
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        <section className="space-y-3 rounded-xl border bg-card p-4">
          <h2 className="text-sm font-medium">Spend per day, last 30 days</h2>
          {daily.length === 0 ? (
            <p className="text-sm text-muted-foreground">No analysis calls in the last 30 days.</p>
          ) : (
            <div className="space-y-2">
              {daily.map((d) => (
                <div key={d.day} className="grid grid-cols-[5.5rem_1fr_auto] items-center gap-3 text-sm">
                  <span className="text-muted-foreground tabular-nums">{new Date(`${d.day}T00:00:00`).toLocaleDateString("en-IN", { day: "numeric", month: "short" })}</span>
                  <div className="h-2 rounded-full bg-muted"><div className="h-2 rounded-full bg-primary" style={{ width: `${(d.cost_usd / maxDay) * 100}%` }} /></div>
                  <span className="tabular-nums">{usd(d.cost_usd)} <span className="text-xs text-muted-foreground">· {d.calls} calls · {compact(d.tokens)} tok</span></span>
                </div>
              ))}
            </div>
          )}
        </section>
        <section className="space-y-3 rounded-xl border bg-card p-4">
          <h2 className="text-sm font-medium">Most expensive calls</h2>
          <ul className="divide-y text-sm">
            {priciest.map((c) => (
              <li key={c.call_id} className="flex items-center gap-3 py-2">
                <div className="min-w-0 flex-1">
                  <CallSubject c={c} />
                  <div className="text-xs text-muted-foreground">
                    {c.prompt_chars ? `${Math.round(c.prompt_chars / 1000)}k chars · ` : ""}{c.input_total != null ? `${compact(c.input_total)} in · ${compact(c.output_tokens)} out` : "tokens not recorded"}
                  </div>
                </div>
                <span className="font-medium tabular-nums">{usd(c.cost_usd, 3)}</span>
              </li>
            ))}
          </ul>
        </section>
      </div>

      <section className="space-y-2">
        <h2 className="text-sm font-medium">Run log</h2>
        {runs.map((r) => <RunRow key={r.run_id} run={r} calls={callsByRun.get(r.run_id) ?? []} />)}
        {runs.length === 0 && <p className="py-8 text-center text-sm text-muted-foreground">No analysis has run yet. Start one from Insights.</p>}
      </section>
    </div>
  )
}

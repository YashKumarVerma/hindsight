"use client"

import Link from "next/link"
import { useMemo, useState } from "react"
import { ArrowDown, ArrowUp, Search } from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { Input } from "@/components/ui/input"
import type { RunDetail } from "@/lib/queries"
import { cn } from "@/lib/utils"

type Call = RunDetail["calls"][number]
type SortKey = "started" | "took" | "prompt" | "input" | "output" | "cost" | "findings" | "workflows"
type Filter = "all" | "running" | "success" | "failed"

const t = (d: string | Date | null) => (d ? new Date(d).getTime() : 0)
const n = (v: number | null | undefined) => (v == null ? "—" : Math.round(v).toLocaleString("en-IN"))
const k = (v: number | null | undefined) => (v == null ? "—" : v < 1000 ? String(v) : `${(v / 1000).toFixed(v < 10_000 ? 1 : 0)}k`)
const usd = (v: number | null | undefined, d = 2) => (v == null ? "—" : `$${v.toFixed(d)}`)
const dur = (ms: number) => {
  const s = Math.max(0, Math.round(ms / 1000))
  if (s < 60) return `${s} s`
  if (s < 3600) return `${Math.floor(s / 60)} m ${s % 60} s`
  return `${Math.floor(s / 3600)} h ${Math.floor((s % 3600) / 60)} m`
}
const clock = (d: string | Date) => new Date(d).toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit", second: "2-digit" })

const tookMs = (c: Call, now: number) => (c.finished_at ? t(c.finished_at) - t(c.started_at) : now - t(c.started_at))
const label = (c: Call) => (c.kind === "synthesis" ? "Synthesis across all analysed conversations" : c.kind === "rebuild" ? "Rebuilding a skill diff" : c.kind === "tool" ? "Designing a tool" : c.title ?? c.session_id?.slice(0, 8) ?? "—")

const SORTERS: Record<SortKey, (c: Call, now: number) => number> = {
  started: (c) => t(c.started_at),
  took: tookMs,
  prompt: (c) => c.prompt_chars ?? -1,
  input: (c) => c.input_total ?? -1,
  output: (c) => c.output_tokens ?? -1,
  cost: (c) => c.cost_usd ?? -1,
  findings: (c) => c.findings ?? -1,
  workflows: (c) => c.workflows ?? -1,
}

function Stat({ label, value, sub }: { label: string; value: React.ReactNode; sub?: React.ReactNode }) {
  return (
    <div className="min-w-0">
      <div className="text-xs text-muted-foreground">{label}</div>
      <div className="truncate text-lg font-semibold tabular-nums">{value}</div>
      {sub && <div className="truncate text-xs text-muted-foreground">{sub}</div>}
    </div>
  )
}

// What a running call is doing right now, from the streamed character counts the analyser writes every 2 s.
function phase(c: Call, now: number) {
  const live = c.progress_at && now - t(c.progress_at) < 8000
  if (c.streamed_chars) return { live, text: `writing the answer · ${k(c.streamed_chars)} chars` }
  if (c.thinking_chars) return { live, text: `thinking · ${k(c.thinking_chars)} chars` }
  return { live: false, text: "reading the prompt" }
}

function Working({ c, now, expected }: { c: Call; now: number; expected?: number }) {
  const elapsed = now - t(c.started_at)
  const exp = expected && c.prompt_chars ? expected * c.prompt_chars : null
  const p = phase(c, now)
  return (
    <li className="space-y-1.5 px-3 py-2.5">
      <div className="flex items-center gap-2 text-sm">
        <span className="relative flex size-2 shrink-0">
          {p.live && <span className="absolute inline-flex size-full animate-ping rounded-full bg-emerald-500 opacity-60" />}
          <span className={cn("relative inline-flex size-2 rounded-full", p.live ? "bg-emerald-500" : "bg-muted-foreground/50")} />
        </span>
        {c.session_id ? <Link href={`/s/${c.session_id}`} className="min-w-0 truncate font-medium hover:underline">{label(c)}</Link> : <span className="min-w-0 truncate font-medium">{label(c)}</span>}
        {c.project && <span className="hidden shrink-0 text-xs text-muted-foreground sm:inline">{c.project}</span>}
        <span className="ml-auto shrink-0 text-xs tabular-nums text-muted-foreground">{dur(elapsed)}{exp ? ` / ~${dur(exp)}` : ""}</span>
      </div>
      <div className="h-1.5 overflow-hidden rounded-full bg-muted">
        {exp ? (
          <div className="progress-stripes h-full rounded-full bg-[var(--viz-3)] transition-[width] duration-1000 ease-linear" style={{ width: `${Math.min(96, (elapsed / exp) * 100)}%` }} />
        ) : (
          <div className="progress-stripes h-full w-full rounded-full bg-[var(--viz-3)]/60" />
        )}
      </div>
      <div className="text-xs text-muted-foreground">
        {Math.round((c.prompt_chars ?? 0) / 1000)}k chars sent · {p.text}
        {exp && elapsed > exp * 1.5 ? " · taking longer than usual" : ""}
      </div>
    </li>
  )
}

function Th({ children, sort, active, desc, onSort, className }: { children: React.ReactNode; sort?: SortKey; active?: boolean; desc?: boolean; onSort?: (k: SortKey) => void; className?: string }) {
  return (
    <th className={cn("px-3 py-2 font-medium whitespace-nowrap", className)}>
      {sort ? (
        <button onClick={() => onSort?.(sort)} className={cn("inline-flex items-center gap-1 hover:text-foreground", active && "text-foreground")}>
          {children}
          {active && (desc ? <ArrowDown className="size-3" /> : <ArrowUp className="size-3" />)}
        </button>
      ) : children}
    </th>
  )
}

export function RunBatch({ d, now, fresh }: { d: RunDetail; now: number; fresh: Set<string> }) {
  const [filter, setFilter] = useState<Filter>("all")
  const [query, setQuery] = useState("")
  const [sort, setSort] = useState<{ key: SortKey; desc: boolean }>({ key: "started", desc: true })
  const running = d.run.status === "running"
  const calls = d.calls

  const counts = useMemo(() => ({
    running: calls.filter((c) => c.status === "running").length,
    success: calls.filter((c) => c.status === "success").length,
    failed: calls.filter((c) => c.status === "failed").length,
  }), [calls])
  const sum = (f: (c: Call) => number | null) => calls.reduce((a, c) => a + (f(c) ?? 0), 0)
  const done = counts.success + counts.failed
  const total = d.run.kind === "session" ? d.run.sessions_total ?? null : null
  const elapsed = (d.run.finished_at ? t(d.run.finished_at) : now) - t(d.run.started_at)
  const perItem = done ? elapsed / done : null
  // Wall-clock per finished item already includes the concurrency.
  const left = total != null && perItem && done >= 2 && running ? Math.max(0, total - done) * perItem : null
  const maxTook = Math.max(1, ...calls.map((c) => tookMs(c, now)))
  const cost = calls.length ? sum((c) => c.cost_usd) : d.run.cost_usd

  const rows = useMemo(() => {
    const needle = query.trim().toLowerCase()
    const out = calls.filter((c) => (filter === "all" || c.status === filter) && (!needle || `${label(c)} ${c.project ?? ""} ${c.error ?? ""}`.toLowerCase().includes(needle)))
    const f = SORTERS[sort.key]
    return out.sort((a, b) => (f(a, now) - f(b, now)) * (sort.desc ? -1 : 1))
  }, [calls, filter, query, sort, now])
  const onSort = (key: SortKey) => setSort((s) => ({ key, desc: s.key === key ? !s.desc : true }))
  const working = calls.filter((c) => c.status === "running")
  const unit = d.run.kind === "session" ? "conversations" : "calls"
  const pct = (v: number) => (total ? (v / total) * 100 : calls.length ? (v / calls.length) * 100 : 0)

  return (
    <div className="space-y-4">
      <section className="space-y-4 rounded-xl border bg-card p-4">
        <div className="flex flex-wrap items-end justify-between gap-2">
          <div>
            <div className="text-3xl font-semibold tabular-nums">
              {done}
              {total != null && <span className="text-muted-foreground"> / {total}</span>}
              <span className="ml-2 text-sm font-normal text-muted-foreground">{unit} {running ? "processed" : "done"}</span>
            </div>
            {counts.failed > 0 && <div className="text-xs text-destructive">{counts.failed} failed</div>}
          </div>
          <div className="text-right text-sm text-muted-foreground tabular-nums">
            {running
              ? left != null ? <>about <span className="font-medium text-foreground">{dur(left)}</span> left</> : counts.running ? "working…" : "starting…"
              : <>finished in <span className="font-medium text-foreground">{dur(elapsed)}</span></>}
            {perItem && d.run.kind === "session" && <div className="text-xs">{(60_000 / perItem).toFixed(1)} per minute</div>}
          </div>
        </div>

        <div className="flex h-2.5 gap-0.5 overflow-hidden rounded-full bg-muted">
          <div className="h-full bg-emerald-600 transition-[width] duration-700" style={{ width: `${pct(counts.success)}%` }} />
          {counts.failed > 0 && <div className="h-full bg-destructive transition-[width] duration-700" style={{ width: `${pct(counts.failed)}%` }} />}
          {counts.running > 0 && <div className="progress-stripes h-full bg-[var(--viz-3)] transition-[width] duration-700" style={{ width: `${Math.max(1.5, pct(counts.running))}%` }} />}
        </div>

        <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-6">
          <Stat label="Elapsed" value={dur(elapsed)} sub={`started ${clock(d.run.started_at)}`} />
          <Stat label="Spent" value={usd(cost)} sub={done ? `${usd(cost / Math.max(1, counts.success), 3)} each` : "USD, as reported"} />
          {d.run.kind === "session"
            ? <Stat label="Findings" value={n(sum((c) => c.findings))} sub={`${calls.filter((c) => (c.findings ?? 0) > 0).length} conversations had some`} />
            : <Stat label="Proposals" value={n(sum((c) => c.proposals))} sub={`${calls.filter((c) => c.kind === "rebuild" && c.status === "success").length} diffs rebuilt`} />}
          <Stat label="Workflows" value={n(sum((c) => c.workflows))} sub="repeatable, for new skills" />
          <Stat label="Tokens in" value={k(sum((c) => c.input_total))} sub={`${k(sum((c) => c.cache_read))} from cache`} />
          <Stat label="Tokens out" value={k(sum((c) => c.output_tokens))} sub={`${k(sum((c) => c.thinking_tokens))} thinking`} />
        </div>
      </section>

      {working.length > 0 && (
        <section className="rounded-xl border bg-card">
          <h3 className="border-b px-3 py-2 text-sm font-medium">Working on now <span className="text-muted-foreground">{working.length}</span></h3>
          <ul className="divide-y">{working.map((c) => <Working key={c.call_id} c={c} now={now} expected={d.expected[c.kind]} />)}</ul>
        </section>
      )}

      <section className="rounded-xl border bg-card">
        <div className="flex flex-wrap items-center gap-2 border-b p-3">
          {(["all", "running", "success", "failed"] as const).map((f) => {
            const c = f === "all" ? calls.length : counts[f]
            if (f !== "all" && !c) return null
            return (
              <button key={f} onClick={() => setFilter(f)} className={cn("rounded-full border px-2.5 py-0.5 text-xs", filter === f ? "border-foreground bg-foreground text-background" : "text-muted-foreground hover:text-foreground")}>
                {f === "success" ? "Done" : f[0].toUpperCase() + f.slice(1)} <span className="tabular-nums opacity-70">{c}</span>
              </button>
            )
          })}
          <div className="relative ml-auto w-full sm:w-64">
            <Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
            <Input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Filter by title, project, error" className="h-8 pl-8 text-sm" />
          </div>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="text-left text-xs text-muted-foreground">
              <tr>
                <Th>Conversation</Th>
                <Th>Status</Th>
                <Th sort="started" active={sort.key === "started"} desc={sort.desc} onSort={onSort}>Started</Th>
                <Th sort="took" active={sort.key === "took"} desc={sort.desc} onSort={onSort}>Took</Th>
                <Th sort="prompt" active={sort.key === "prompt"} desc={sort.desc} onSort={onSort} className="text-right">Sent</Th>
                <Th sort="input" active={sort.key === "input"} desc={sort.desc} onSort={onSort} className="text-right">Tokens in</Th>
                <Th sort="output" active={sort.key === "output"} desc={sort.desc} onSort={onSort} className="text-right">Out</Th>
                <Th sort="cost" active={sort.key === "cost"} desc={sort.desc} onSort={onSort} className="text-right">Cost</Th>
                <Th sort="findings" active={sort.key === "findings"} desc={sort.desc} onSort={onSort} className="text-right">Findings</Th>
                <Th sort="workflows" active={sort.key === "workflows"} desc={sort.desc} onSort={onSort} className="text-right">Workflows</Th>
              </tr>
            </thead>
            <tbody className="tabular-nums">
              {rows.map((c) => {
                const took = tookMs(c, now)
                return (
                  <tr key={c.call_id} className={cn("border-t align-top", fresh.has(c.call_id) && "row-flash", c.status === "running" && "bg-primary/[0.03]")}>
                    <td className="max-w-96 min-w-56 px-3 py-2">
                      {c.session_id ? <Link href={`/s/${c.session_id}`} className="line-clamp-1 hover:underline">{label(c)}</Link> : <span className="line-clamp-1 text-muted-foreground">{label(c)}</span>}
                      {c.project && <div className="text-xs text-muted-foreground">{c.project}</div>}
                      {c.error && <div className="mt-0.5 line-clamp-2 text-xs text-destructive" title={c.error}>{c.error}</div>}
                    </td>
                    <td className="px-3 py-2">
                      <Badge variant={c.status === "success" ? "secondary" : c.status === "failed" ? "destructive" : "outline"}>
                        {c.status === "running" && <span className="size-1.5 animate-pulse rounded-full bg-[var(--viz-3)]" />}
                        {c.status === "success" ? "done" : c.status}
                      </Badge>
                    </td>
                    <td className="px-3 py-2 whitespace-nowrap text-muted-foreground">{clock(c.started_at)}</td>
                    <td className="px-3 py-2">
                      <div className="w-24">
                        <div className="text-xs whitespace-nowrap">{dur(took)}</div>
                        <div className="mt-1 h-1 rounded-full bg-muted">
                          <div className={cn("h-1 rounded-full", c.status === "failed" ? "bg-destructive" : c.status === "running" ? "progress-stripes bg-[var(--viz-3)]" : "bg-[var(--viz-bar)]")} style={{ width: `${(took / maxTook) * 100}%` }} />
                        </div>
                      </div>
                    </td>
                    <td className="px-3 py-2 text-right whitespace-nowrap">{c.prompt_chars == null ? "—" : `${k(c.prompt_chars)} chars`}</td>
                    <td className="px-3 py-2 text-right">
                      {k(c.input_total)}
                      {!!c.cache_read && c.input_total ? <div className="text-xs text-muted-foreground">{Math.round((c.cache_read / c.input_total) * 100)}% cached</div> : null}
                    </td>
                    <td className="px-3 py-2 text-right whitespace-nowrap">
                      {c.status === "running" ? <span className="text-muted-foreground">{c.streamed_chars || c.thinking_chars ? `${k((c.streamed_chars ?? 0) + (c.thinking_chars ?? 0))} chars…` : "…"}</span> : k(c.output_tokens)}
                    </td>
                    <td className="px-3 py-2 text-right">{usd(c.cost_usd, 3)}</td>
                    <td className="px-3 py-2 text-right">{c.kind === "synthesis" ? `${c.proposals ?? 0} prop.` : c.findings ?? "—"}</td>
                    <td className="px-3 py-2 text-right">{c.workflows ?? "—"}</td>
                  </tr>
                )
              })}
              {!rows.length && (
                <tr><td colSpan={10} className="px-3 py-6 text-center text-sm text-muted-foreground">{calls.length ? "Nothing matches the filter." : running ? "Waiting for the first call to start…" : "No calls recorded."}</td></tr>
              )}
            </tbody>
          </table>
        </div>
      </section>
      {d.run.error && <p className="text-sm text-destructive">{d.run.error}</p>}
    </div>
  )
}

"use client"

import Link from "next/link"
import { useRouter } from "next/navigation"
import { useEffect, useMemo, useState } from "react"
import { ArrowDown, Loader2, Search, Sparkles, Wrench } from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { SelectionBar } from "@/components/selection-bar"
import { Input } from "@/components/ui/input"
import type { Example, ToolUsage } from "@/lib/tool-usage"
import { cn } from "@/lib/utils"

const n = (v: number) => v.toLocaleString()
const pct = (a: number, b: number) => (b ? `${((a / b) * 100).toFixed(a / b < 0.1 ? 1 : 0)}%` : "—")
export const ago = (d: Date | string | null, now: number) => {
  if (!d) return "—"
  const h = (now - new Date(d).getTime()) / 3_600_000
  return h < 1 ? "just now" : h < 24 ? `${Math.round(h)} h ago` : `${Math.round(h / 24)} d ago`
}
const toolLabel = (name: string) => name.replace(/^mcp__(claude_ai_)?/, "").replace(/__/g, " › ")

export function Stat({ label, value, sub }: { label: string; value: React.ReactNode; sub?: React.ReactNode }) {
  return (
    <div className="min-w-0 rounded-xl border bg-card p-4">
      <div className="text-xs text-muted-foreground">{label}</div>
      <div className="mt-1 text-2xl font-semibold tabular-nums">{value}</div>
      {sub && <div className="mt-0.5 text-xs text-muted-foreground">{sub}</div>}
    </div>
  )
}

function Examples({ examples }: { examples: Example[] }) {
  return (
    <ul className="mt-2 space-y-1.5">
      {examples.map((e) => (
        <li key={e.event_id}>
          <Link href={`/s/${e.session_id}?focus=${e.event_id}`} className="block rounded-md border bg-muted/30 px-2.5 py-1.5 hover:bg-muted/60">
            <div className="flex items-center gap-2 text-xs text-muted-foreground">
              <span className="min-w-0 truncate">{e.title}</span>
              {e.failed && <Badge variant="destructive" className="h-4 px-1 text-[10px]">failed</Badge>}
            </div>
            <code className="line-clamp-2 font-mono text-xs break-all">{e.text}</code>
          </Link>
        </li>
      ))}
    </ul>
  )
}

// <details> that only renders its examples once opened: hundreds of closed rows stay light.
function Fold({ summary, examples, className, open: initial = false }: { summary: React.ReactNode; examples: Example[]; className?: string; open?: boolean }) {
  const [open, setOpen] = useState(initial)
  return (
    <details className={className} open={initial} onToggle={(e) => setOpen(e.currentTarget.open)}>
      {summary}
      {open && <Examples examples={examples} />}
    </details>
  )
}

export function Spark({ daily }: { daily: number[] }) {
  const max = Math.max(1, ...daily)
  return (
    <div className="flex h-5 w-24 items-end gap-px" title={`Last ${daily.length} days`}>
      {daily.map((v, i) => <div key={i} className="flex-1 rounded-[1px] bg-[var(--viz-bar)]" style={{ height: v ? `${Math.max(12, (v / max) * 100)}%` : "2px", opacity: v ? 1 : 0.25 }} />)}
    </div>
  )
}

const SECTIONS = [["candidates", "Build a tool"], ["failures", "Failures"], ["patterns", "Bash patterns"], ["tools", "All tools"]] as const

export function ToolsView({ data, designed, designing }: { data: ToolUsage; designed: Record<string, number>; designing: string[] }) {
  const router = useRouter()
  const [picked, setPicked] = useState<Set<string>>(() => new Set())
  const [starting, setStarting] = useState(false)
  const [startError, setStartError] = useState<string | null>(null)
  const busy = new Set(designing)
  // Refresh while designs run so rows flip from "Designing" to "View design".
  useEffect(() => {
    if (!designing.length) return
    const t = setInterval(() => router.refresh(), 5000)
    return () => clearInterval(t)
  }, [designing.length, router])
  async function designPicked() {
    setStarting(true)
    setStartError(null)
    const r = await fetch("/api/analysis", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ action: "tools", patterns: [...picked] }) })
    const body = await r.json().catch(() => ({}))
    setStarting(false)
    if (!r.ok) return setStartError(body.error ?? "Could not start the designs.")
    setPicked(new Set())
    router.refresh()
  }
  const [now] = useState(() => Date.now())
  const [query, setQuery] = useState("")
  const [hideOverlap, setHideOverlap] = useState(false)
  const [allErrors, setAllErrors] = useState(false)
  const [allPatterns, setAllPatterns] = useState(false)
  const [allTools, setAllTools] = useState(false)
  const [sortBy, setSortBy] = useState<"calls" | "sessions" | "errors">("calls")
  const t = data.totals

  const patterns = useMemo(() => {
    const needle = query.trim().toLowerCase()
    return data.patterns
      .filter((p) => (!hideOverlap || !p.overlap) && (!needle || p.sig.toLowerCase().includes(needle) || p.projects.some((x) => x.toLowerCase().includes(needle))))
      .sort((a, b) => b[sortBy] - a[sortBy])
  }, [data.patterns, query, hideOverlap, sortBy])

  return (
    <div className="mx-auto w-full max-w-7xl space-y-8 px-4 py-6 sm:px-6 lg:px-10">
      <div className="space-y-3">
        <p className="max-w-3xl text-sm text-muted-foreground">
          Every tool call Claude made across your conversations. Bash commands are grouped into patterns (<code className="font-mono">git push</code>, <code className="font-mono">curl gitlab…/api</code>), so work you repeat in many conversations, or that keeps failing, stands out as a candidate for a script, skill or MCP tool.
        </p>
        <nav className="flex flex-wrap gap-2 text-sm">
          {SECTIONS.map(([id, label]) => <a key={id} href={`#${id}`} className="rounded-full border px-3 py-1 text-muted-foreground hover:text-foreground">{label}</a>)}
        </nav>
      </div>

      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 lg:grid-cols-5">
        <Stat label="Tool calls" value={n(t.calls)} sub={`in ${n(t.sessions)} conversations`} />
        <Stat label="Failed" value={pct(t.errors, t.calls)} sub={`${n(t.errors)} calls`} />
        <Stat label="Bash" value={pct(t.bash, t.calls)} sub={`${n(t.bash)} calls, ${n(t.patterns)} patterns`} />
        <Stat label="Bash doing built-in work" value={pct(t.overlap, t.bash)} sub="grep, cat, ls, sed… where Grep, Read or Glob would do" />
        <Stat label="Distinct tools" value={n(data.tools.length)} sub={`${data.tools.filter((x) => x.kind === "mcp").length} from MCP servers`} />
      </div>

      <section id="candidates" className="scroll-mt-4 space-y-3">
        <div>
          <h2 className="flex items-center gap-2 text-lg font-semibold"><Wrench className="size-4" />Build a tool for these</h2>
          <p className="text-sm text-muted-foreground">Commands Claude rebuilds by hand in many conversations, ranked by how widely they recur and weighted up when they fail. Open one to see every call and have Claude design a script or skill for it.</p>
        </div>
        <div className="overflow-x-auto rounded-xl border bg-card">
          <table className="w-full text-sm">
            <thead className="text-left text-xs text-muted-foreground">
              <tr>
                <th className="w-8 py-2 pl-3">
                  <input type="checkbox" aria-label="Select all candidates" className="size-4 cursor-pointer align-middle accent-foreground"
                    checked={data.candidates.length > 0 && data.candidates.every((c) => picked.has(c.sig) || busy.has(c.sig))}
                    onChange={(e) => setPicked(e.target.checked ? new Set(data.candidates.filter((c) => !busy.has(c.sig)).map((c) => c.sig)) : new Set())} />
                </th>
                <th className="w-10 px-3 py-2 text-right font-medium">#</th>
                <th className="px-3 py-2 font-medium">Pattern</th>
                <th className="px-3 py-2 text-right font-medium">Conversations</th>
                <th className="px-3 py-2 text-right font-medium">Calls</th>
                <th className="px-3 py-2 font-medium">Failed</th>
                <th className="hidden px-3 py-2 font-medium lg:table-cell">Projects</th>
                <th className="px-3 py-2" />
              </tr>
            </thead>
            <tbody className="tabular-nums">
              {data.candidates.map((c, i) => {
                const href = `/tools/pattern?p=${encodeURIComponent(c.sig)}`
                const designs = designed[c.sig] ?? 0
                const rate = c.errors / c.calls
                return (
                  <tr key={c.sig} className={cn("group border-t hover:bg-muted/30", picked.has(c.sig) && "bg-muted/50")}>
                    <td className="py-2.5 pl-3">
                      <input type="checkbox" aria-label={`Select ${c.sig}`} disabled={busy.has(c.sig)} className="size-4 cursor-pointer align-middle accent-foreground disabled:cursor-not-allowed disabled:opacity-40"
                        checked={picked.has(c.sig)} onChange={() => setPicked((p) => { const n = new Set(p); if (n.has(c.sig)) n.delete(c.sig); else n.add(c.sig); return n })} />
                    </td>
                    <td className="px-3 py-2.5 text-right text-muted-foreground">{i + 1}</td>
                    <td className="px-3 py-2.5"><Link href={href} className="font-mono font-medium break-all group-hover:underline">{c.sig}</Link></td>
                    <td className="px-3 py-2.5 text-right">{n(c.sessions)}</td>
                    <td className="px-3 py-2.5 text-right text-muted-foreground">{n(c.calls)}</td>
                    <td className="px-3 py-2.5">
                      {c.errors ? (
                        <div className="flex items-center gap-2" title={`${c.errors} of ${c.calls} calls failed`}>
                          <div className="h-1.5 w-16 rounded-full bg-muted"><div className="h-1.5 rounded-full bg-destructive" style={{ width: `${Math.min(100, Math.max(6, rate * 400))}%` }} /></div>
                          <span className="text-xs text-destructive">{pct(c.errors, c.calls)}</span>
                        </div>
                      ) : <span className="text-xs text-muted-foreground">none</span>}
                    </td>
                    <td className="hidden max-w-56 truncate px-3 py-2.5 text-xs text-muted-foreground lg:table-cell">{c.projects.join(", ")}</td>
                    <td className="px-3 py-2 text-right whitespace-nowrap">
                      {busy.has(c.sig) ? (
                        <Button size="sm" variant="outline" className="h-7" nativeButton={false} render={<Link href={href} />}>
                          <Loader2 className="size-3.5 animate-spin" />Designing…
                        </Button>
                      ) : (
                        <Button size="sm" variant={designs ? "outline" : "default"} className="h-7" nativeButton={false} render={<Link href={href} />}>
                          <Sparkles className="size-3.5" />{designs ? `View ${designs} design${designs > 1 ? "s" : ""}` : "Design tool"}
                        </Button>
                      )}
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
              <SelectionBar count={picked.size} noun="tool" action={`Design ${picked.size} tool${picked.size === 1 ? "" : "s"}`} busy={starting} error={startError}
          detail={`about $${(picked.size * 0.45).toFixed(2)}, one after another; your usage limits apply`}
          onRun={designPicked} onClear={() => { setPicked(new Set()); setStartError(null) }} />
      </section>

      <section id="failures" className="scroll-mt-4 space-y-3">
        <div>
          <h2 className="text-lg font-semibold">Recurring failures</h2>
          <p className="text-sm text-muted-foreground">Tool errors grouped by their shape (paths, numbers and quoted text masked). Rejections and permission blocks are yours or your settings; the rest are things a tool or a skill line could prevent.</p>
        </div>
        <div className="divide-y rounded-xl border bg-card">
          {data.errors.slice(0, allErrors ? 40 : 10).map((e) => (
            <Fold key={`${e.tool}-${e.sig}`} className="px-4 py-2.5" examples={e.examples} summary={
              <summary className="flex cursor-pointer list-none items-center gap-3 text-sm">
                <span className="w-10 shrink-0 text-right font-medium tabular-nums">{e.count}</span>
                <Badge variant="outline" className="shrink-0 font-mono">{toolLabel(e.tool)}</Badge>
                <span className="min-w-0 flex-1 truncate">{e.sig}</span>
                <span className="hidden shrink-0 text-xs text-muted-foreground sm:inline">{e.sessions} conv. · {ago(e.last, now)}</span>
              </summary>} />
          ))}
        </div>
              {!allErrors && data.errors.length > 10 && <Button variant="outline" size="sm" className="w-full" onClick={() => setAllErrors(true)}>Show {Math.min(40, data.errors.length) - 10} more failure types</Button>}
      </section>

      <section id="patterns" className="scroll-mt-4 space-y-3">
        <div className="flex flex-wrap items-end gap-3">
          <div className="flex-1">
            <h2 className="text-lg font-semibold">Bash patterns</h2>
            <p className="text-sm text-muted-foreground">Each command reduced to its main step: setup like <code className="font-mono">cd</code> and trailing filters like <code className="font-mono">| head</code> dropped.</p>
          </div>
          <label className="flex items-center gap-2 text-sm text-muted-foreground"><input type="checkbox" checked={hideOverlap} onChange={(e) => setHideOverlap(e.target.checked)} />Hide built-in overlap</label>
          <div className="relative w-full sm:w-60">
            <Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
            <Input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Filter by command or project" className="h-8 pl-8 text-sm" />
          </div>
        </div>
        <div className="overflow-x-auto rounded-xl border bg-card">
          <table className="w-full text-sm">
            <thead className="text-left text-xs text-muted-foreground">
              <tr>
                <th className="px-3 py-2 font-medium">Pattern</th>
                {(["calls", "sessions", "errors"] as const).map((k) => (
                  <th key={k} className="px-3 py-2 text-right font-medium">
                    <button onClick={() => setSortBy(k)} className={cn("inline-flex items-center gap-1 hover:text-foreground", sortBy === k && "text-foreground")}>
                      {k === "sessions" ? "Conversations" : k === "errors" ? "Failed" : "Calls"}{sortBy === k && <ArrowDown className="size-3" />}
                    </button>
                  </th>
                ))}
                <th className="px-3 py-2 font-medium">Projects</th>
                <th className="px-3 py-2 font-medium whitespace-nowrap">Last used</th>
              </tr>
            </thead>
            <tbody className="tabular-nums">
              {patterns.slice(0, allPatterns ? 150 : 25).map((p) => (
                <tr key={p.sig} className="border-t align-top">
                  <td className="max-w-md px-3 py-2">
                    <Fold examples={p.examples} summary={
                      <summary className="cursor-pointer list-none">
                        <Link href={`/tools/pattern?p=${encodeURIComponent(p.sig)}`} onClick={(e) => e.stopPropagation()} className="font-mono break-all hover:underline">{p.sig}</Link>
                        {p.overlap && <Badge variant="secondary" className="ml-2">use {p.overlap}</Badge>}
                      </summary>} />
                  </td>
                  <td className="px-3 py-2 text-right">{n(p.calls)}</td>
                  <td className="px-3 py-2 text-right">{n(p.sessions)}</td>
                  <td className={cn("px-3 py-2 text-right", p.errors && "text-destructive")}>{p.errors ? `${p.errors} · ${pct(p.errors, p.calls)}` : "—"}</td>
                  <td className="px-3 py-2 text-xs text-muted-foreground">{p.projects.join(", ")}</td>
                  <td className="px-3 py-2 text-xs whitespace-nowrap text-muted-foreground">{ago(p.last, now)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
              {!allPatterns && patterns.length > 25 && <Button variant="outline" size="sm" className="w-full" onClick={() => setAllPatterns(true)}>Show all {Math.min(150, patterns.length)} patterns</Button>}
      </section>

      <section id="tools" className="scroll-mt-4 space-y-3">
        <h2 className="text-lg font-semibold">All tools</h2>
        <div className="overflow-x-auto rounded-xl border bg-card">
          <table className="w-full text-sm">
            <thead className="text-left text-xs text-muted-foreground">
              <tr>
                {["Tool", "Source", "Calls", "Failed", "Conversations", "Last 30 days", "Last used"].map((h) => (
                  <th key={h} className={cn("px-3 py-2 font-medium whitespace-nowrap", ["Calls", "Failed", "Conversations"].includes(h) && "text-right")}>{h}</th>
                ))}
              </tr>
            </thead>
            <tbody className="tabular-nums">
              {data.tools.slice(0, allTools ? undefined : 15).map((x) => (
                <tr key={x.name} className="border-t">
                  <td className="px-3 py-2 font-mono text-xs">{toolLabel(x.name)}</td>
                  <td className="px-3 py-2 text-xs text-muted-foreground">{x.kind === "mcp" ? x.server ?? "MCP" : x.kind}</td>
                  <td className="px-3 py-2 text-right">{n(x.calls)}</td>
                  <td className={cn("px-3 py-2 text-right whitespace-nowrap", x.errors && "text-destructive")}>{x.errors ? `${x.errors} · ${pct(x.errors, x.calls)}` : "—"}</td>
                  <td className="px-3 py-2 text-right">{n(x.sessions)}</td>
                  <td className="px-3 py-2"><Spark daily={x.daily} /></td>
                  <td className="px-3 py-2 text-xs whitespace-nowrap text-muted-foreground">{ago(x.last, now)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
              {!allTools && data.tools.length > 15 && <Button variant="outline" size="sm" className="w-full" onClick={() => setAllTools(true)}>Show all {data.tools.length} tools</Button>}
      </section>
    </div>
  )
}

"use client"

import Link from "next/link"
import { useRouter } from "next/navigation"
import { useCallback, useEffect, useState } from "react"
import { Check, ChevronRight, Copy, FileCode, Loader2, Sparkles } from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import type { PatternDetail, ToolProposal } from "@/lib/tool-usage"
import { cn } from "@/lib/utils"

type Run = { run_id: number; status: string; error: string | null }
type Live = { status: string; error: string | null; started_at: string; streamed: number; thinking: number }

const KIND = { script: "script", skill: "skill", skill_with_script: "skill + script" } as Record<string, string>
const when = (d: Date | string | null) => (d ? new Date(d).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) : "")

function CopyButton({ text }: { text: string }) {
  const [done, setDone] = useState(false)
  return (
    <Button size="sm" variant="ghost" className="h-7 px-2" onClick={() => navigator.clipboard.writeText(text).then(() => { setDone(true); setTimeout(() => setDone(false), 1500) })}>
      {done ? <Check className="size-3.5" /> : <Copy className="size-3.5" />}{done ? "Copied" : "Copy"}
    </Button>
  )
}

function ProposalCard({ p }: { p: ToolProposal }) {
  const s = p.spec
  const callLink = (n: number) => { const c = s.sample?.[n - 1]; return c ? `/s/${c.session_id}?focus=${c.event_id}` : null }
  return (
    // Collapsed to name, kind and one line until clicked, so several proposals stay scannable.
    <details className="group rounded-xl border bg-card">
      <summary className="flex cursor-pointer list-none items-start gap-3 p-4 hover:bg-muted/30">
        <ChevronRight className="mt-0.5 size-4 shrink-0 text-muted-foreground transition-transform group-open:rotate-90" />
        <div className="min-w-0 flex-1 space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <code className="font-mono text-base font-semibold">{p.name}</code>
            <Badge>{KIND[p.kind] ?? p.kind}</Badge>
            {s.existing_skill && <Badge variant="outline">extends {s.existing_skill}</Badge>}
            <span className="ml-auto text-xs text-muted-foreground">
              {s.failure_handling.length} failures handled · {s.files.length} file{s.files.length === 1 ? "" : "s"} · {when(p.created_at)}{p.cost_usd != null ? ` · $${p.cost_usd.toFixed(2)}` : ""}
            </span>
          </div>
          <p className="line-clamp-1 text-sm text-muted-foreground group-open:line-clamp-none group-open:text-foreground">{p.summary}</p>
        </div>
      </summary>
      <div className="space-y-5 border-t px-5 pt-4 pb-5">
      <p className="text-sm text-muted-foreground">{s.why} <span className="text-xs">(from {p.calls_sent} of {p.calls_seen} calls)</span></p>

      <section className="space-y-2">
        <h4 className="text-xs font-medium tracking-wide text-muted-foreground uppercase">Interface</h4>
        <pre className="overflow-x-auto rounded-md bg-muted/50 px-3 py-2 font-mono text-sm">{s.usage}</pre>
        {s.params.length > 0 && (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <tbody>
                {s.params.map((x) => (
                  <tr key={x.name} className="border-t align-top first:border-t-0">
                    <td className="py-1.5 pr-3 font-mono whitespace-nowrap">{x.name}{x.required && <span className="text-destructive">*</span>}</td>
                    <td className="py-1.5 pr-3">{x.description}</td>
                    <td className="py-1.5 font-mono text-xs whitespace-nowrap text-muted-foreground">{x.example}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {s.covers.length > 0 && (
        <section className="space-y-2">
          <h4 className="text-xs font-medium tracking-wide text-muted-foreground uppercase">Replaces these calls</h4>
          <ul className="space-y-1 text-sm">
            {s.covers.map((c, i) => {
              const href = callLink(c.call)
              return (
                <li key={i} className="flex gap-2">
                  {href ? <Link href={href} className="shrink-0 text-xs text-muted-foreground underline underline-offset-2">call {c.call}</Link> : <span className="shrink-0 text-xs text-muted-foreground">call {c.call}</span>}
                  <code className="min-w-0 font-mono text-xs break-all">{c.invocation}</code>
                </li>
              )
            })}
          </ul>
        </section>
      )}

      {s.failure_handling.length > 0 && (
        <section className="space-y-2">
          <h4 className="text-xs font-medium tracking-wide text-muted-foreground uppercase">Failures it handles</h4>
          <ul className="space-y-1.5 text-sm">
            {s.failure_handling.map((f, i) => <li key={i}><span className="text-destructive">{f.failure}</span> <span className="text-muted-foreground">→</span> {f.handling}</li>)}
          </ul>
        </section>
      )}

      {s.not_covered && <p className="text-sm text-muted-foreground"><span className="font-medium text-foreground">Left out: </span>{s.not_covered}</p>}

      {s.files.map((f) => (
        <section key={f.path} className="overflow-hidden rounded-lg border">
          <div className="flex items-center gap-2 border-b bg-muted/40 px-3 py-1.5">
            <FileCode className="size-3.5 text-muted-foreground" />
            <code className="min-w-0 flex-1 truncate font-mono text-xs">{f.path}</code>
            <CopyButton text={f.content} />
          </div>
          <pre className="max-h-[32rem] overflow-auto p-3 font-mono text-xs leading-5">{f.content}</pre>
        </section>
      ))}
      </div>
    </details>
  )
}

export function PatternView({ d, proposals, run }: { d: PatternDetail; proposals: ToolProposal[]; run: Run | null }) {
  const router = useRouter()
  const [runId, setRunId] = useState<number | null>(run?.status === "running" ? run.run_id : null)
  const [live, setLive] = useState<Live | null>(null)
  const [error, setError] = useState<string | null>(run?.status === "failed" ? run.error : null)
  const [starting, setStarting] = useState(false)
  const [onlyFailed, setOnlyFailed] = useState(false)
  const [allCalls, setAllCalls] = useState(false)
  const [now, setNow] = useState(() => Date.now())

  const poll = useCallback(async (id: number) => {
    const r = await fetch(`/api/analysis/runs/${id}`, { cache: "no-store" })
    if (!r.ok) return
    const body = await r.json()
    const call = body.calls?.[0]
    setLive({ status: body.run.status, error: body.run.error, started_at: body.run.started_at, streamed: call?.streamed_chars ?? 0, thinking: call?.thinking_chars ?? 0 })
    if (body.run.status !== "running") {
      setRunId(null)
      if (body.run.status === "failed") setError(body.run.error ?? "The design run failed.")
      router.refresh()
    }
  }, [router])

  useEffect(() => {
    if (!runId) return
    const p = setInterval(() => poll(runId), 2000)
    const t = setInterval(() => setNow(Date.now()), 1000)
    return () => { clearInterval(p); clearInterval(t) }
  }, [runId, poll])

  async function design() {
    setStarting(true)
    setError(null)
    setLive(null)
    const r = await fetch("/api/analysis", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ action: "tool", pattern: d.pattern }) })
    const body = await r.json().catch(() => ({}))
    setStarting(false)
    if (r.ok) setRunId(body.run_id)
    else setError(body.error ?? "Could not start the design run.")
  }

  const shown = onlyFailed ? d.calls.filter((c) => c.is_error) : d.calls
  const elapsed = live ? Math.max(0, Math.round((now - new Date(live.started_at).getTime()) / 1000)) : 0

  return (
    <div className="mx-auto w-full max-w-6xl space-y-6 px-4 py-6 sm:px-6 lg:px-10">
      <section className="space-y-3">
        <Link href="/tools#candidates" className="text-sm text-muted-foreground hover:text-foreground">← Tools</Link>
        <h2 className="font-mono text-2xl font-semibold break-all">{d.pattern}</h2>
        <div className="flex flex-wrap gap-x-5 gap-y-1 text-sm text-muted-foreground">
          <span><span className="font-medium text-foreground tabular-nums">{d.total}</span> calls</span>
          <span><span className="font-medium text-foreground tabular-nums">{d.sessions}</span> conversations</span>
          <span className={cn(d.failed && "text-destructive")}><span className="font-medium tabular-nums">{d.failed}</span> failed</span>
          <span>{d.projects.slice(0, 6).map(([p, n]) => `${p} (${n})`).join(", ")}</span>
        </div>
      </section>

      <section className="flex flex-wrap items-center gap-3 rounded-xl border bg-card p-4">
        <div className="min-w-0 flex-1 text-sm">
          <div className="font-medium">Design a tool for this</div>
          <p className="text-muted-foreground">
            Claude reads {d.estimate.sent} of these calls (every failure first) and your skill list, then proposes a script or skill with its interface, how it covers each case, the failures it handles, and draft files.
            About ${d.estimate.usd.toFixed(2)} of plan usage ({Math.round(d.estimate.chars / 1000)}k characters).
          </p>
        </div>
        <Button onClick={design} disabled={starting || !!runId}>
          {starting || runId ? <Loader2 className="size-4 animate-spin" /> : <Sparkles className="size-4" />}
          {runId ? "Designing…" : proposals.length ? "Design again" : "Design a tool"}
        </Button>
        {runId && (
          <div className="w-full text-sm text-muted-foreground">
            <span className="relative mr-2 inline-flex size-2"><span className="absolute inline-flex size-full animate-ping rounded-full bg-emerald-500 opacity-60" /><span className="relative inline-flex size-2 rounded-full bg-emerald-500" /></span>
            {elapsed} s · {live?.streamed ? `writing the proposal, ${Math.round(live.streamed / 100) / 10}k chars` : live?.thinking ? `thinking, ${Math.round(live.thinking / 100) / 10}k chars` : "reading the calls"}
            <Link href={`/analysis/runs/${runId}`} className="ml-2 underline underline-offset-4">run page</Link>
          </div>
        )}
        {error && <p className="w-full text-sm text-destructive">{error}</p>}
      </section>

      {proposals.length > 0 && (
        <section className="space-y-2">
          <h3 className="text-sm font-medium">Proposed tools <span className="text-muted-foreground">{proposals.length}</span></h3>
          {proposals.map((p) => <ProposalCard key={p.proposal_id} p={p} />)}
        </section>
      )}

      <section className="space-y-2">
        <div className="flex items-center gap-3">
          <h3 className="flex-1 text-sm font-medium">Calls <span className="text-muted-foreground">{shown.length}{d.total > d.calls.length ? ` of ${d.total}` : ""}</span></h3>
          {d.failed > 0 && <label className="flex items-center gap-2 text-sm text-muted-foreground"><input type="checkbox" checked={onlyFailed} onChange={(e) => setOnlyFailed(e.target.checked)} />Only failures</label>}
        </div>
        <ul className="divide-y rounded-xl border bg-card">
          {(allCalls ? shown : shown.slice(0, 15)).map((c) => (
            <li key={c.event_id} className="px-4 py-2.5">
              <Link href={`/s/${c.session_id}?focus=${c.event_id}`} className="group block space-y-1">
                <div className="flex items-center gap-2 text-xs text-muted-foreground">
                  <span className="min-w-0 truncate group-hover:underline">{c.title}</span>
                  <span className="shrink-0">· {c.project} · {when(c.at)}</span>
                  {c.is_error && <Badge variant="destructive" className="h-4 px-1 text-[10px]">failed</Badge>}
                </div>
                <code className="line-clamp-3 font-mono text-xs break-all">{c.cmd}</code>
                {c.is_error && c.result && <div className="line-clamp-2 font-mono text-xs text-destructive">{c.result}</div>}
              </Link>
            </li>
          ))}
        </ul>
        {!allCalls && shown.length > 15 && (
          <Button variant="outline" size="sm" className="w-full" onClick={() => setAllCalls(true)}>Show all {shown.length} calls</Button>
        )}
      </section>
    </div>
  )
}

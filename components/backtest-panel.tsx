"use client"

import Link from "next/link"
import { useEffect, useState } from "react"
import { ExternalLink, FlaskConical, Loader2, Square } from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible"
import { Markdown } from "@/components/markdown"
import type { Backtest, BacktestCase, BacktestReplay, BacktestStep } from "@/lib/queries"
import { cn } from "@/lib/utils"

type Estimate = { estimate_usd: number; runs: number; cases: { finding: number; title: string }[]; skipped: { finding_id: number; why: string }[] }

const usd = (v: number) => `$${v.toFixed(2)}`
const VERDICT = {
  fixed: { label: "Fixed", tone: "border-emerald-600/40 text-emerald-700 dark:text-emerald-400" },
  not_fixed: { label: "Not fixed", tone: "border-red-600/40 text-red-700 dark:text-red-400" },
  unclear: { label: "Unclear", tone: "text-muted-foreground" },
} as const
const CUT = { skill_load: "Replayed from where the skill loaded.", prompt: "Replayed from your message:", tool_result: "Replayed from a tool result, the step before the finding." }

function Steps({ steps, error }: { steps: BacktestStep[]; error?: string }) {
  if (error) return <p className="text-xs text-destructive">Failed: {error}</p>
  if (!steps.length) return <p className="text-xs text-muted-foreground">Nothing.</p>
  return (
    <div className="space-y-2">
      {steps.slice(0, 12).map((s, i) => s.tool ? (
        <pre key={i} className="overflow-x-auto rounded bg-muted px-2 py-1.5 font-mono text-[11px] leading-4 whitespace-pre-wrap break-all">
          <span className="font-semibold">{s.tool}</span> {typeof s.input === "object" && s.input && "command" in s.input ? String((s.input as { command: unknown }).command) : JSON.stringify(s.input)}
        </pre>
      ) : <Markdown key={i} className="text-xs leading-5">{s.text ?? ""}</Markdown>)}
    </div>
  )
}

function CaseCard({ c }: { c: BacktestCase }) {
  const v = c.verdict ? VERDICT[c.verdict] : null
  return (
    <li className="space-y-2 rounded-lg border bg-card p-3">
      <div className="flex flex-wrap items-center gap-2">
        {v ? <Badge variant="outline" className={v.tone}>{v.label}</Badge> : <Badge variant="outline" className="text-destructive">Failed</Badge>}
        {c.regression && <Badge variant="outline" className="border-amber-600/40 text-amber-700 dark:text-amber-400">Regression</Badge>}
        <span className="min-w-0 flex-1 text-sm font-medium">{c.title}</span>
        {c.cost_usd != null && <span className="text-xs text-muted-foreground tabular-nums">{usd(c.cost_usd)}</span>}
      </div>
      <p className="text-sm text-muted-foreground">{c.reason ?? c.error}</p>
      <Collapsible>
        <CollapsibleTrigger className="text-xs text-muted-foreground hover:text-foreground">Show the replies ›</CollapsibleTrigger>
        <CollapsibleContent className="mt-2 space-y-3">
          <div className="text-xs text-muted-foreground">
            {CUT[c.cut_kind]}{c.prompt && c.cut_kind === "prompt" && <span className="text-foreground"> “{c.prompt.slice(0, 300)}”</span>}{" "}
            <Link href={`/s/${c.session_id}${c.cut_event_id ? `?focus=${c.cut_event_id}` : ""}`} className="inline-flex items-center gap-1 underline-offset-4 hover:text-foreground hover:underline">
              {c.session_title}<ExternalLink className="size-3" />
            </Link>
          </div>
          <div className="grid gap-3 md:grid-cols-3">
            {([["In the conversation", [{ steps: c.original.slice(0, 6), cost: 0 }]], ["Current skill", c.control], ["Proposed skill", c.candidate]] as [string, BacktestReplay[]][]).map(([label, runs]) => (
              <div key={label} className="min-w-0 space-y-2">
                <h4 className="text-xs font-medium tracking-wide text-muted-foreground uppercase">{label}</h4>
                {runs.map((r, i) => (
                  <div key={i} className={cn(i > 0 && "border-t pt-2")}><Steps steps={r.steps} error={r.error} /></div>
                ))}
              </div>
            ))}
          </div>
        </CollapsibleContent>
      </Collapsible>
    </li>
  )
}

export function BacktestPanel({ proposalId, initial, rebuiltAt }: { proposalId: string; initial: Backtest | null; rebuiltAt: string | null }) {
  const [b, setB] = useState(initial)
  const [estimate, setEstimate] = useState<Estimate | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const running = b?.status === "running"

  useEffect(() => {
    if (!running) return
    const t = setInterval(async () => {
      const r = await fetch(`/api/backtest?proposal_id=${proposalId}`).then((r) => r.json()).catch(() => null)
      if (r?.backtest) setB(r.backtest)
    }, 3000)
    return () => clearInterval(t)
  }, [running, proposalId])

  async function post(label: string, body: object) {
    setBusy(label)
    setError(null)
    const r = await fetch("/api/backtest", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) })
    const j = await r.json().catch(() => ({}))
    setBusy(null)
    if (!r.ok) { setError(j.error ?? "Something went wrong."); return null }
    return j
  }
  const refresh = async () => setB((await fetch(`/api/backtest?proposal_id=${proposalId}`).then((r) => r.json())).backtest)

  const counts = b ? { fixed: 0, not_fixed: 0, unclear: 0, ...Object.groupBy(b.cases, (c) => c.verdict ?? "failed") } : null
  const n = (k: string) => (counts?.[k as keyof typeof counts] as unknown[] | undefined)?.length ?? 0
  const outdated = b && rebuiltAt && new Date(rebuiltAt) > new Date(b.started_at)

  return (
    <section className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="text-lg font-semibold">Backtest</h3>
        <p className="min-w-0 basis-full text-sm text-muted-foreground sm:flex-1 sm:basis-auto">
          Replays the step before each finding, once with the current SKILL.md and once with this one, then Claude judges whether the finding is handled. Tools never run.
        </p>
        {!running && !estimate && (
          <Button size="sm" variant="outline" disabled={!!busy} onClick={async () => setEstimate(await post("estimate", { action: "estimate", proposal_id: proposalId }))}>
            {busy === "estimate" ? <Loader2 className="size-3.5 animate-spin" /> : <FlaskConical className="size-3.5" />}{b ? "Backtest again" : "Backtest"}
          </Button>
        )}
        {running && (
          <Button size="sm" variant="outline" disabled={!!busy} onClick={async () => { if (await post("stop", { action: "stop", backtest_id: b!.backtest_id })) refresh() }}>
            <Square className="size-3.5" />Stop
          </Button>
        )}
      </div>

      {estimate && (
        <div className="flex flex-wrap items-center gap-3 rounded-lg border bg-muted/30 p-3 text-sm">
          <span className="min-w-0 flex-1">
            {estimate.cases.length
              ? <>Replays {estimate.cases.length} finding{estimate.cases.length === 1 ? "" : "s"}, {estimate.runs} times with each version, about <strong>{usd(estimate.estimate_usd)}</strong> of your plan.{estimate.skipped.length > 0 && ` ${estimate.skipped.length} skipped.`}</>
              : "None of this proposal's findings can be replayed."}
          </span>
          {estimate.cases.length > 0 && (
            <Button size="sm" disabled={!!busy} onClick={async () => { if (await post("start", { action: "start", proposal_id: proposalId })) { setEstimate(null); refresh() } }}>
              {busy === "start" && <Loader2 className="size-3.5 animate-spin" />}Run backtest
            </Button>
          )}
          <Button size="sm" variant="ghost" onClick={() => setEstimate(null)}>Cancel</Button>
          {estimate.skipped.length > 0 && (
            <ul className="basis-full text-xs text-muted-foreground">{estimate.skipped.map((s) => <li key={s.finding_id}>Finding {s.finding_id}: {s.why}.</li>)}</ul>
          )}
        </div>
      )}
      {error && <p className="text-sm text-destructive">{error}</p>}

      {b && (
        <>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm">
            {running ? (
              <span className="inline-flex items-center gap-2"><Loader2 className="size-3.5 animate-spin" />{b.cases_done} of {b.cases_total ?? "…"} findings replayed · {usd(b.cost_usd)} so far</span>
            ) : (
              <>
                <span><strong className="text-emerald-700 dark:text-emerald-400">{n("fixed")}</strong> fixed</span>
                <span><strong className="text-red-700 dark:text-red-400">{n("not_fixed")}</strong> not fixed</span>
                <span><strong>{n("unclear")}</strong> unclear</span>
                {b.cases.some((c) => c.regression) && <span><strong className="text-amber-700 dark:text-amber-400">{b.cases.filter((c) => c.regression).length}</strong> regression</span>}
                {n("failed") > 0 && <span className="text-destructive">{n("failed")} failed</span>}
                <span className="text-muted-foreground">{usd(b.cost_usd)} · {new Date(b.started_at).toLocaleString(undefined, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}</span>
              </>
            )}
          </div>
          {b.status === "failed" && <p className="text-sm text-destructive">{b.error}</p>}
          {b.status === "stopped" && <p className="text-sm text-muted-foreground">Stopped after {b.cases_done} finding{b.cases_done === 1 ? "" : "s"}.</p>}
          {outdated && <p className="text-sm text-amber-700 dark:text-amber-400">The diff was rebuilt after this backtest, so it tested an older version.</p>}
          {b.cases.length > 0 && <ul className="space-y-2">{b.cases.map((c) => <CaseCard key={c.finding_id} c={c} />)}</ul>}
        </>
      )}
    </section>
  )
}

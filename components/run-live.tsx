"use client"

import Link from "next/link"
import { useRouter } from "next/navigation"
import { useCallback, useEffect, useRef, useState } from "react"
import { ArrowUpRight, Check, CircleAlert, Circle, Loader2, RotateCcw, Sparkles, Square, TimerOff } from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { RunBatch } from "@/components/run-batch"
import { FindingCard } from "@/components/insights-view"
import type { RunDetail } from "@/lib/queries"
import { cn } from "@/lib/utils"

type StepState = "done" | "active" | "pending" | "failed"

const n = (v: number | null | undefined) => (v == null ? "—" : Math.round(v).toLocaleString("en-IN"))
const secs = (ms: number) => (ms < 60_000 ? `${Math.max(0, Math.round(ms / 1000))} s` : `${Math.floor(ms / 60_000)} m ${Math.round((ms % 60_000) / 1000)} s`)
const t = (d: string | Date | null) => (d ? new Date(d).getTime() : 0)

function Step({ state, title, children }: { state: StepState; title: string; children?: React.ReactNode }) {
  return (
    <li className="flex gap-3">
      <div className="flex flex-col items-center">
        <span
          className={cn(
            "flex size-6 shrink-0 items-center justify-center rounded-full border",
            state === "done" && "border-emerald-600 bg-emerald-600 text-white",
            state === "active" && "border-primary",
            state === "failed" && "border-destructive bg-destructive text-white",
            state === "pending" && "text-muted-foreground",
          )}
        >
          {state === "done" ? <Check className="size-3.5" /> : state === "active" ? <Loader2 className="size-3.5 animate-spin" /> : state === "failed" ? <CircleAlert className="size-3.5" /> : <Circle className="size-2" />}
        </span>
        <span className="my-1 w-px flex-1 bg-border" />
      </div>
      <div className="min-w-0 flex-1 pb-5">
        <div className={cn("text-sm font-medium", state === "pending" && "text-muted-foreground")}>{title}</div>
        {children && <div className="mt-0.5 text-sm text-muted-foreground">{children}</div>}
      </div>
    </li>
  )
}

export function RunLive({ initial }: { initial: RunDetail }) {
  const router = useRouter()
  const [d, setD] = useState(initial)
  const [now, setNow] = useState(() => Date.now())
  const [rerunError, setRerunError] = useState<string | null>(null)
  const [skew, setSkew] = useState(() => t(initial.now) - Date.now())
  // Rows that started or changed status since the last poll, so the table can flash them.
  const [fresh, setFresh] = useState<Set<string>>(() => new Set())
  const prevCalls = useRef(new Map(initial.calls.map((c) => [c.call_id, c.status])))
  const running = d.run.status === "running"

  const load = useCallback(async () => {
    const r = await fetch(`/api/analysis/runs/${initial.run.run_id}`, { cache: "no-store" })
    if (!r.ok) return
    const next: RunDetail = await r.json()
    setSkew(t(next.now) - Date.now())
    setFresh(new Set(next.calls.filter((c) => prevCalls.current.get(c.call_id) !== c.status).map((c) => c.call_id)))
    prevCalls.current = new Map(next.calls.map((c) => [c.call_id, c.status]))
    setD(next)
  }, [initial.run.run_id])

  useEffect(() => {
    if (!running) return
    const poll = setInterval(load, 2000)
    const tick = setInterval(() => setNow(Date.now()), 1000)
    return () => { clearInterval(poll); clearInterval(tick) }
  }, [running, load])

  const serverNow = now + skew
  const call = d.calls[0]
  const isSingle = d.run.kind === "session" && d.calls.length <= 1
  const startedFor = serverNow - t(d.run.started_at)
  const callElapsed = call ? (call.finished_at ? t(call.finished_at) - t(call.started_at) : serverNow - t(call.started_at)) : 0
  const expectedMs = call?.prompt_chars && d.expected_ms_per_char ? call.prompt_chars * d.expected_ms_per_char : null
  const stuck = running && !call && startedFor > 60_000

  const prepState: StepState = call ? "done" : d.run.status === "failed" ? "failed" : "active"
  const wasStopped = d.run.status === "stopped"
  const readState: StepState = !call ? (d.run.status === "failed" ? "failed" : "pending") : call.status === "running" ? "active" : call.status === "success" ? "done" : wasStopped ? "pending" : "failed"
  const saveState: StepState = d.run.status === "success" ? "done" : call?.status === "success" ? "active" : "pending"

  const [stopError, setStopError] = useState<string | null>(null)
  const [stopping, setStopping] = useState<string | null>(null)
  async function stop(when: "now" | "reset") {
    setStopError(null)
    setStopping(when)
    const r = await fetch("/api/analysis", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ action: "stop", run_id: d.run.run_id, when }) })
    setStopping(null)
    if (!r.ok) setStopError((await r.json().catch(() => ({}))).error ?? "Could not stop the run.")
    else load()
  }
  const canStop = running && (d.run.kind === "session" || d.run.kind === "synthesis")
  const clockOf = (x: string | Date) => new Date(x).toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" })

  async function rerun() {
    if (!d.session) return
    setRerunError(null)
    const r = await fetch("/api/analysis", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ action: "session", session_id: d.session.session_id }) })
    const body = await r.json().catch(() => ({}))
    if (r.ok) router.push(`/analysis/runs/${body.run_id}`)
    else setRerunError(body.error ?? "Could not start the analysis.")
  }

  return (
    <div className={cn("mx-auto w-full space-y-6 px-4 py-6 sm:px-6", isSingle ? "max-w-4xl" : "max-w-7xl lg:px-10")}>
      <section className="space-y-1">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="text-lg font-semibold">
            {d.session ? <>Analysing “{d.session.title}”</> : d.run.kind === "synthesis" ? "Synthesising skill proposals" : d.run.kind === "tool" ? <>Designing a tool for <code className="font-mono">{d.run.subject}</code></> : "Analysing conversations"}
          </h2>
          <Badge variant={d.run.status === "success" ? "secondary" : d.run.status === "failed" ? "destructive" : d.run.status === "stopped" ? "secondary" : "outline"}>
            {running && <Loader2 className="size-3 animate-spin" />}{d.run.status === "running" ? "running" : d.run.status}
          </Badge>
        </div>
        <p className="text-sm text-muted-foreground">
          Run #{d.run.run_id} · {d.run.model} · started {new Date(d.run.started_at).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", second: "2-digit" })}
          {d.run.finished_at && ` · took ${secs(t(d.run.finished_at) - t(d.run.started_at))}`}
          {d.run.cost_usd > 0 && ` · $${d.run.cost_usd.toFixed(3)} (USD, as Claude Code reports it)`}
        </p>
        {d.run.status === "stopped" && <p className="text-sm">{d.run.stop_reason ?? "Stopped."} Conversations it didn&apos;t finish stay pending for the next run.</p>}
      </section>

      {canStop && (
        <section className="flex flex-wrap items-center gap-2 rounded-xl border bg-card px-4 py-3 text-sm">
          <div className="min-w-0 flex-1">
            {d.run.stop_at ? (
              <>
                <span className="font-medium">Stops at {clockOf(d.run.stop_at)}.</span>{" "}
                <span className="text-muted-foreground">Nothing new starts in the last 2 minutes; calls still running 30 s before are cut and stay pending.</span>
              </>
            ) : d.reset ? (
              <span className="text-muted-foreground">
                5-hour usage window: {Math.round(d.reset.utilization * 100)}% used, resets at {clockOf(d.reset.resets_at)}. Stop before then to keep the new window for your own work.
              </span>
            ) : (
              <span className="text-muted-foreground">Stopping cuts the calls in flight; finished conversations are kept.</span>
            )}
          </div>
          {d.reset && !d.run.stop_at && (
            <Button size="sm" variant="outline" onClick={() => stop("reset")} disabled={!!stopping}>
              {stopping === "reset" ? <Loader2 className="size-3.5 animate-spin" /> : <TimerOff className="size-3.5" />}Stop before {clockOf(d.reset.resets_at)} reset
            </Button>
          )}
          <Button size="sm" variant="destructive" onClick={() => stop("now")} disabled={!!stopping}>
            {stopping === "now" ? <Loader2 className="size-3.5 animate-spin" /> : <Square className="size-3.5" />}Stop now
          </Button>
          {stopError && <p className="w-full text-destructive">{stopError}</p>}
        </section>
      )}

      {isSingle && d.session && (
        <ol className="rounded-xl border bg-card p-4 pb-0">
          <Step state="done" title="Run started">
            {d.session.project} · {d.session.prompts} prompts · {n(d.session.tool_calls)} tool calls in the conversation
          </Step>
          <Step state={prepState} title="Prepared the transcript">
            {call ? (
              <>
                {Math.round((call.prompt_chars ?? 0) / 1000)}k characters: your prompts, Claude&apos;s replies and failed tool calls. Successful tool calls are counted, not sent.
                {d.session.skills?.length ? <> Includes the current SKILL.md of {d.session.skills.map((s, i) => <span key={s}>{i ? ", " : ""}<code className="font-mono">{s}</code></span>)}.</> : " No skills were used, so it looks for repeatable workflows only."}
              </>
            ) : stuck ? (
              <span className="text-destructive">The analyser hasn&apos;t picked this up after {secs(startedFor)}. Check the run log, or try again.</span>
            ) : (
              "Reading the conversation from the database…"
            )}
          </Step>
          <Step state={readState} title={readState === "active" ? "Claude is reviewing the conversation" : "Claude reviewed the conversation"}>
            {call?.status === "running" && (
              <>
                {secs(callElapsed)} so far{expectedMs ? `, usually about ${secs(expectedMs)} for this size` : ""}. It checks what you had to do after each skill ran, corrections and failures, and repeatable workflows.
                {expectedMs && (
                  <div className="mt-2 h-1.5 max-w-sm rounded-full bg-muted">
                    <div className="h-1.5 rounded-full bg-primary transition-all" style={{ width: `${Math.min(95, (callElapsed / expectedMs) * 100)}%` }} />
                  </div>
                )}
              </>
            )}
            {call?.status === "success" && <>Took {secs(callElapsed)} · {n(call.input_total)} input tokens, {n(call.output_tokens)} output · ${call.cost_usd?.toFixed(3)}</>}
            {call?.status === "failed" && <span className={wasStopped ? "text-muted-foreground" : "text-destructive"}>{call.error}</span>}
            {!call && d.run.status === "failed" && <span className="text-destructive">{d.run.error}</span>}
          </Step>
          <Step state={saveState} title="Saved findings">
            {d.run.status === "success" && call && <>{call.findings ?? 0} findings and {call.workflows ?? 0} workflows recorded. The conversation is marked as analysed.</>}
          </Step>
        </ol>
      )}

      {!isSingle && <RunBatch d={d} now={serverNow} fresh={fresh} />}

      {d.run.status !== "running" && (
        <div className="flex flex-wrap gap-2">
          {d.session && <Button size="sm" nativeButton={false} render={<Link href={`/s/${d.session.session_id}`} />}><ArrowUpRight className="size-3.5" />Open conversation</Button>}
          <Button size="sm" variant="outline" nativeButton={false} render={<Link href="/insights" />}><Sparkles className="size-3.5" />All insights</Button>
          {d.session && <Button size="sm" variant="ghost" onClick={rerun}><RotateCcw className="size-3.5" />Analyse again</Button>}
          {rerunError && <span className="self-center text-sm text-destructive">{rerunError}</span>}
        </div>
      )}

      {d.run.status === "success" && d.session?.analysed_by_this_run && d.session.summary && (
        <section className="space-y-2">
          <h3 className="text-sm font-medium">Summary</h3>
          <p className="text-sm leading-6">{d.session.summary}</p>
        </section>
      )}

      {d.run.status !== "running" && (d.run.kind === "session" || d.findings.length > 0) && (
        <section className="space-y-2">
          <h3 className="text-sm font-medium">Findings <span className="text-muted-foreground">{d.findings.length}</span></h3>
          {d.findings.map((f) => <FindingCard key={f.finding_id} f={f} onChange={load} />)}
          {d.findings.length === 0 && d.run.status === "success" && (
            <p className="rounded-lg border border-dashed p-4 text-sm text-muted-foreground">
              No skill findings. {d.session?.skills?.length ? "The skills used here did their job without follow-ups or corrections." : "No skills were used in this conversation."}
            </p>
          )}
        </section>
      )}

      {d.run.status === "success" && d.session?.analysed_by_this_run && (d.session.workflows?.length ?? 0) > 0 && (
        <section className="space-y-2">
          <h3 className="text-sm font-medium">Repeatable workflows <span className="text-muted-foreground">{d.session.workflows!.length}</span></h3>
          <p className="text-xs text-muted-foreground">These feed the new-skill proposals once the same workflow shows up in another conversation.</p>
          <ul className="space-y-2">
            {d.session.workflows!.map((w) => (
              <li key={w.name} className="rounded-lg border bg-card p-3 text-sm">
                <div className="flex flex-wrap items-center gap-2">
                  <code className="font-mono font-medium">{w.name}</code>
                  {w.covered_by_skill ? <Badge variant="secondary">covered by {w.covered_by_skill}</Badge> : <Badge variant="outline">no skill covers this</Badge>}
                </div>
                <p className="mt-1 text-muted-foreground">{w.description}</p>
                <ol className="mt-2 list-decimal space-y-0.5 pl-5">{w.steps.map((s, i) => <li key={i}>{s}</li>)}</ol>
              </li>
            ))}
          </ul>
        </section>
      )}

      {d.run.kind === "synthesis" && d.proposals.length > 0 && (
        <section className="space-y-2">
          <h3 className="text-sm font-medium">Proposals from this run</h3>
          <ul className="divide-y rounded-lg border text-sm">
            {d.proposals.map((p) => (
              <li key={p.proposal_id} className="flex items-center gap-2 px-3 py-2">
                <Badge variant="outline">{p.kind === "new_skill" ? "new skill" : "update"}</Badge>
                <code className="font-mono">{p.name}</code>
                <span className="min-w-0 truncate text-muted-foreground">{p.title}</span>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  )
}

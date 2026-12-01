"use client"

import Link from "next/link"
import { useRouter } from "next/navigation"
import { useState } from "react"
import { ArrowLeft, Check, FlaskConical, ChevronLeft, ChevronRight, ExternalLink, FileDiff, FilePen, Loader2, RotateCcw, Undo2, X } from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible"
import { Markdown } from "@/components/markdown"
import { SkillDiff } from "@/components/skill-diff"
import type { BacktestSummary, ProposalDetail } from "@/lib/queries"
import { cn, withFrom } from "@/lib/utils"

const home = (p: string) => p.replace(/^\/Users\/[^/]+/, "~")
const fmt = (d: Date | string | null) => (d ? new Date(d).toLocaleString(undefined, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) : "")
const STATUS_TONE: Record<string, string> = {
  open: "border-sky-600/40 text-sky-700 dark:text-sky-400",
  accepted: "border-amber-600/40 text-amber-700 dark:text-amber-400",
  applied: "border-emerald-600/40 text-emerald-700 dark:text-emerald-400",
  dismissed: "text-muted-foreground",
  superseded: "text-muted-foreground",
}

function Aside({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="space-y-2">
      <h3 className="text-xs font-medium tracking-wide text-muted-foreground uppercase">{title}</h3>
      {children}
    </section>
  )
}

export function ProposalView({ proposal: p, findings, siblings, backtest, from }: ProposalDetail & { backtest: BacktestSummary | null; from?: string | null }) {
  const router = useRouter()
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [more, setMore] = useState(false)

  const isNew = p.kind === "new_skill"
  const applied = p.status === "applied"
  const after = p.rebuilt_skill_md ?? (isNew ? p.draft : null)
  const before = applied ? (p.previous_skill_md ?? "") : isNew ? "" : (p.rebuilt_base_md ?? p.disk?.text ?? "")
  const stale = !applied && !!after && (isNew ? p.disk?.text != null : !!p.rebuilt_base_sha && p.disk?.sha !== p.rebuilt_base_sha)
  const missing = !isNew && !applied && p.disk?.text == null
  const canApply = p.status === "accepted" && !!p.rebuilt_skill_md && !stale
  const path = home(p.applied_path ?? p.disk?.realPath ?? `~/.claude/skills/${p.name}/SKILL.md`)
  const conversations = new Set([...findings.map((f) => f.session_id), ...p.evidence.map((e) => e.session_id)]).size

  const at = siblings.findIndex((s) => s.proposal_id === p.proposal_id)
  const prev = at > 0 ? siblings[at - 1] : null
  const next = at >= 0 && at < siblings.length - 1 ? siblings[at + 1] : null

  async function call(label: string, url: string, method: string, body: object) {
    setBusy(label)
    setError(null)
    const r = await fetch(url, { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) })
    setBusy(null)
    if (r.ok) router.refresh()
    else setError((await r.json().catch(() => ({}))).error ?? "Something went wrong.")
  }
  const setStatus = (status: string) => call(status, "/api/insights", "PATCH", { type: "proposal", id: p.proposal_id, status })
  const skills = (action: string) => call(action, "/api/skills", "POST", { action, proposal_id: p.proposal_id })
  const spin = (label: string, Icon: typeof Check) => (busy === label ? <Loader2 className="size-3.5 animate-spin" /> : <Icon className="size-3.5" />)

  return (
    <div className="mx-auto w-full max-w-7xl space-y-6 px-4 py-6">
      <nav className="flex flex-wrap items-center gap-2 text-sm">
        <Link href={withFrom("/insights", from)} className="inline-flex items-center gap-1 text-muted-foreground hover:text-foreground"><ArrowLeft className="size-3.5" />Insights</Link>
        {siblings.length > 1 && at >= 0 && (
          <div className="ml-auto flex items-center gap-1">
            <span className="mr-1 text-xs text-muted-foreground tabular-nums">{at + 1} of {siblings.length} {p.status} {isNew ? "new skills" : "updates"}</span>
            <Button size="icon" variant="ghost" className="size-7" disabled={!prev} nativeButton={false} render={prev ? <Link href={withFrom(`/insights/proposals/${prev.proposal_id}`, from)} title={prev.name} /> : <span />}><ChevronLeft className="size-4" /></Button>
            <Button size="icon" variant="ghost" className="size-7" disabled={!next} nativeButton={false} render={next ? <Link href={withFrom(`/insights/proposals/${next.proposal_id}`, from)} title={next.name} /> : <span />}><ChevronRight className="size-4" /></Button>
          </div>
        )}
      </nav>

      <header className="space-y-3">
        <div className="flex flex-wrap items-center gap-2">
          <code className="rounded bg-muted px-2 py-0.5 font-mono text-sm font-medium">{p.name}</code>
          <Badge variant="outline" className={cn(isNew && "border-emerald-600/40 text-emerald-700 dark:text-emerald-400")}>{isNew ? "new skill" : "skill update"}</Badge>
          <Badge variant="outline" className={STATUS_TONE[p.status]}>{p.status}{applied && p.applied_at ? ` ${fmt(p.applied_at)}` : ""}</Badge>
          <span className="text-xs text-muted-foreground">{p.confidence} confidence</span>
        </div>
        <h2 className="max-w-4xl text-2xl font-semibold tracking-tight text-balance">{p.title}</h2>
        <button className={cn("block max-w-3xl text-left text-muted-foreground", !more && "line-clamp-3")} onClick={() => setMore(!more)} title={more ? "Show less" : "Show all"}>
          {isNew ? p.description : (p.rebuilt_summary ?? p.rationale)}
        </button>

        <div className="flex flex-wrap items-center gap-2 pt-1">
          {p.status === "open" && (
            <>
              <Button size="sm" onClick={() => setStatus("accepted")} disabled={!!busy}>{spin("accepted", Check)}Accept</Button>
              <Button size="sm" variant="outline" onClick={() => setStatus("dismissed")} disabled={!!busy}>{spin("dismissed", X)}Dismiss</Button>
            </>
          )}
          {p.status === "accepted" && (
            <>
              {canApply && <Button size="sm" onClick={() => skills("apply")} disabled={!!busy}>{spin("apply", FilePen)}{isNew ? "Create skill" : "Apply to SKILL.md"}</Button>}
              <Button size="sm" variant="ghost" onClick={() => setStatus("open")} disabled={!!busy}>{spin("open", RotateCcw)}Back to open</Button>
            </>
          )}
          {applied && <Button size="sm" variant="outline" onClick={() => skills("undo")} disabled={!!busy}>{spin("undo", Undo2)}Undo</Button>}
          {p.status === "dismissed" && <Button size="sm" variant="outline" onClick={() => setStatus("open")} disabled={!!busy}>{spin("open", RotateCcw)}Reopen</Button>}
          {!applied && !missing && !isNew && after && (
            <Button size="sm" variant="ghost" onClick={() => skills("rebuild")} disabled={!!busy}>{spin("rebuild", RotateCcw)}{busy === "rebuild" ? "Rebuilding…" : "Rebuild diff"}</Button>
          )}
          {!isNew && !applied && p.rebuilt_skill_md && (
            <Button size="sm" variant="ghost" nativeButton={false} render={<Link href={withFrom(`/insights/proposals/${p.proposal_id}/backtest`, from)} />}>
              <FlaskConical className="size-3.5" />Backtest
              {backtest && <span className="text-muted-foreground">{backtest.status === "running" ? "· running" : `· ${backtest.fixed} of ${backtest.cases} fixed`}</span>}
            </Button>
          )}
          {p.status === "accepted" && !canApply && !missing && <span className="text-sm text-muted-foreground">{stale ? "Rebuild the diff before applying." : "Build the diff to apply it."}</span>}
          {applied && <span className="text-sm text-muted-foreground">Written to <code className="font-mono text-xs">{path}</code></span>}
        </div>
        {error && <p className="text-sm text-destructive">{error}</p>}
        {busy === "rebuild" && <p className="text-sm text-muted-foreground">Claude is merging the edits into the current file. A minute or two for a long skill.</p>}
      </header>

      <div className="grid gap-8 lg:grid-cols-[minmax(0,1fr)_20rem]">
        <main className="min-w-0 space-y-3">
          {stale && (
            <p className="rounded-lg border border-amber-600/30 bg-amber-500/10 px-3 py-2 text-sm text-amber-800 dark:text-amber-300">
              {isNew ? "A skill with this name now exists, so this can't be created." : "SKILL.md changed after this diff was built. The diff is against the older file; rebuild it before applying."}
            </p>
          )}
          {after ? (
            <SkillDiff before={before} after={after} path={path} fill />
          ) : (
            <div className="flex flex-col items-start gap-3 rounded-xl border border-dashed p-6 text-sm">
              <p className="text-muted-foreground">
                {missing ? "This skill isn't in ~/.claude/skills (it may come from a plugin), so there's no file to diff against." : "No diff yet. Claude merges these edits into your current SKILL.md to show exactly what changes. One call, usually $0.05 to $0.30."}
              </p>
              {!missing && <Button size="sm" onClick={() => skills("rebuild")} disabled={!!busy}>{spin("rebuild", FileDiff)}{busy === "rebuild" ? "Building the diff…" : "Show diff"}</Button>}
            </div>
          )}
        </main>

        <aside className="space-y-6 lg:sticky lg:top-4 lg:self-start">
          {p.rationale && (
            <Aside title="Why">
              <p className="text-sm leading-6">{p.rationale}</p>
            </Aside>
          )}
          <Aside title="Evidence">
            <p className="text-sm text-muted-foreground">
              {isNew ? `This workflow repeated in ${p.occurrence_count} conversations.` : `${findings.length} finding${findings.length === 1 ? "" : "s"} from ${conversations} conversation${conversations === 1 ? "" : "s"}.`}
            </p>
            {findings.length > 0 && (
              <ul className="space-y-3">
                {findings.map((f) => (
                  <li key={f.finding_id} className="space-y-1 rounded-lg border bg-card p-3 text-sm">
                    <div className="font-medium">{f.title}</div>
                    {f.evidence_quote && <blockquote className="border-l-2 pl-2 text-xs text-muted-foreground italic">“{f.evidence_quote}”</blockquote>}
                    <Link href={`/s/${f.session_id}${f.evidence_event_id ? `?focus=${f.evidence_event_id}` : ""}`} className="inline-flex items-center gap-1 text-xs text-muted-foreground underline-offset-4 hover:text-foreground hover:underline">
                      <span className="truncate">{f.session_title}</span><ExternalLink className="size-3 shrink-0" />
                    </Link>
                  </li>
                ))}
              </ul>
            )}
            {isNew && p.evidence.length > 0 && (
              <ul className="space-y-2">
                {p.evidence.map((e) => (
                  <li key={e.session_id} className="space-y-0.5 rounded-lg border bg-card p-3 text-sm">
                    <Link href={`/s/${e.session_id}`} className="inline-flex items-center gap-1 font-medium underline-offset-4 hover:underline">
                      <span className="truncate">{e.title ?? e.session_id.slice(0, 8)}</span><ExternalLink className="size-3 shrink-0" />
                    </Link>
                    {e.note && <p className="text-xs text-muted-foreground">{e.note}</p>}
                  </li>
                ))}
              </ul>
            )}
          </Aside>
          {!isNew && p.draft && (
            <Collapsible>
              <CollapsibleTrigger className="text-xs font-medium tracking-wide text-muted-foreground uppercase hover:text-foreground">Edit instructions ›</CollapsibleTrigger>
              <CollapsibleContent>
                <div className="mt-2 rounded-lg border bg-muted/30 p-3"><Markdown className="text-sm leading-6">{p.draft}</Markdown></div>
              </CollapsibleContent>
            </Collapsible>
          )}
          <p className="text-xs text-muted-foreground">Proposed {fmt(p.created_at)}{p.rebuilt_at && !isNew ? ` · diff built ${fmt(p.rebuilt_at)}` : ""}</p>
        </aside>
      </div>
    </div>
  )
}

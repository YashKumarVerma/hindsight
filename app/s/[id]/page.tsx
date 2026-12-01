import Link from "next/link"
import { withFrom } from "@/lib/utils"
import { notFound } from "next/navigation"
import { GitBranch, GitFork, GitPullRequest, Folder, ShieldAlert, Sparkles } from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { SidebarTrigger } from "@/components/ui/sidebar"
import { Timeline, type SubagentMap } from "@/components/timeline"
import { ScrollToFocus } from "@/components/scroll-to-focus"
import { AnalyseButton } from "@/components/analyse-button"
import { isUuid } from "@/lib/db"
import { getSession, getSessionInsight, getTimeline, getTranscripts, type Row } from "@/lib/queries"

const fmtDate = (d: Date | null) =>
  d ? d.toLocaleString(undefined, { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" }) : "—"

function fmtDuration(a: Date | null, b: Date | null) {
  if (!a || !b) return null
  const min = Math.round((b.getTime() - a.getTime()) / 60_000)
  return min < 60 ? `${min} min` : `${Math.floor(min / 60)} h ${min % 60} min`
}

export default async function SessionPage(props: PageProps<"/s/[id]">) {
  const { id } = await props.params
  const f = (await props.searchParams).focus
  const focus = typeof f === "string" && /^\d+$/.test(f) ? f : undefined
  if (!isUuid(id)) notFound()
  const [session, rows, transcripts, insight] = await Promise.all([getSession(id), getTimeline(id), getTranscripts(id), getSessionInsight(id)])
  if (!session) notFound()

  const byTranscript = new Map<number, Row[]>()
  for (const r of rows) byTranscript.set(r.transcript_id, [...(byTranscript.get(r.transcript_id) ?? []), r])

  const main = transcripts.find((t) => t.kind === "main")
  const subagents: SubagentMap = new Map()
  const orphans: { label: string; rows: Row[] }[] = []
  for (const t of transcripts.filter((t) => t.kind === "subagent")) {
    const entry = { label: [t.agent_type, t.agent_description].filter(Boolean).join(" · ") || t.agent_id || "subagent", rows: byTranscript.get(t.transcript_id) ?? [] }
    if (t.spawned_by_tool_call_id) subagents.set(t.spawned_by_tool_call_id, entry)
    else orphans.push(entry)
  }
  const mainRows = main ? byTranscript.get(main.transcript_id) ?? [] : []

  return (
    <div className="flex min-h-svh flex-col">
      {focus && <ScrollToFocus id={focus} />}
      <header className="sticky top-0 z-10 flex items-center gap-2 border-b bg-background/90 px-4 py-2.5 backdrop-blur">
        <SidebarTrigger />
        <h1 className="min-w-0 truncate text-sm font-medium">{session.title}</h1>
        <span className="ml-auto hidden shrink-0 text-xs text-muted-foreground sm:block">{fmtDate(session.started_at)}</span>
      </header>

      <div className="mx-auto w-full max-w-3xl px-4 py-6">
        <section className="mb-8 space-y-3 rounded-xl border bg-card p-4 text-sm">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-muted-foreground">
            {session.cwd && <span className="flex min-w-0 items-center gap-1.5"><Folder className="size-3.5 shrink-0" /><code className="truncate font-mono text-xs">{session.cwd}</code></span>}
            {session.git_branch && session.git_branch !== "HEAD" && <span className="flex items-center gap-1.5"><GitBranch className="size-3.5" />{session.git_branch}</span>}
            {fmtDuration(session.started_at, session.ended_at) && <span>{fmtDuration(session.started_at, session.ended_at)}</span>}
            {session.entrypoint && <span>{session.entrypoint} {session.cli_version}</span>}
            {session.human_messages > 0 && <span className="ml-auto"><AnalyseButton sessionId={session.id} analysed={!!insight || !!session.analysis_blocked} /></span>}
          </div>
          <div className="flex flex-wrap gap-1.5">
            {(session.models ?? []).map((m) => <Badge key={m} variant="secondary">{m}</Badge>)}
            <Badge variant="outline">{session.human_messages} prompts</Badge>
            <Badge variant="outline">{session.tool_calls.toLocaleString()} tool calls</Badge>
            {session.subagents > 0 && <Badge variant="outline">{session.subagents} subagents</Badge>}
            {session.output_tokens != null && <Badge variant="outline">{Math.round(session.output_tokens).toLocaleString()} output tokens</Badge>}
            {session.cost_usd != null && <Badge variant="outline">${session.cost_usd.toFixed(2)} (USD, as recorded)</Badge>}
          </div>
          {session.forked_from && (
            <p className="flex items-center gap-1.5 text-muted-foreground">
              <GitFork className="size-3.5" />Forked from{" "}
              <Link className="text-foreground underline underline-offset-4" href={`/s/${session.forked_from}`}>{session.forked_from_title ?? session.forked_from}</Link>
              <span>· earlier history hidden here</span>
            </p>
          )}
          {session.prs && session.prs.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5">
              <GitPullRequest className="size-3.5 text-muted-foreground" />
              {session.prs.map((p) => (
                <a key={p.url} href={p.url} target="_blank" rel="noreferrer">
                  <Badge variant="outline" className="hover:bg-muted">{p.repo.split("/").at(-1)} !{p.number}</Badge>
                </a>
              ))}
            </div>
          )}
        </section>

        {session.analysis_blocked && (
          <section className="mb-8 flex gap-2 rounded-xl border border-amber-500/40 bg-amber-500/5 p-4 text-sm">
            <ShieldAlert className="mt-0.5 size-4 shrink-0 text-amber-600 dark:text-amber-400" />
            <div>
              <div className="font-medium">Analysis blocked by Claude&apos;s safeguards <span className="font-normal text-muted-foreground">({session.analysis_blocked})</span></div>
              <p className="text-muted-foreground">Claude refused to review this conversation, so it&apos;s marked done and batch runs skip it. Re-analyse retries it once, at the usual cost.</p>
            </div>
          </section>
        )}

        {insight && (
          <section className="mb-8 space-y-2 rounded-xl border border-dashed bg-muted/20 p-4 text-sm">
            <div className="flex items-center gap-2 text-xs font-medium tracking-wide text-muted-foreground uppercase">
              <Sparkles className="size-3.5" />Hindsight analysis
              <span className="font-normal normal-case">· {fmtDate(insight.analyzed_at)}</span>
              <Link href={withFrom("/insights", `/s/${id}`)} className="ml-auto font-normal normal-case underline underline-offset-4">all insights</Link>
            </div>
            {insight.summary && <p>{insight.summary}</p>}
            {insight.findings.length > 0 && (
              <ul className="space-y-1">
                {insight.findings.map((f) => (
                  <li key={f.finding_id} className="flex gap-2">
                    <Badge variant="secondary" className="shrink-0" render={<Link href={withFrom(`/insights?tab=findings&skill=${encodeURIComponent(f.skill_name)}`, `/s/${id}`)} title={`All findings for ${f.skill_name}`} />}>{f.skill_name}</Badge>
                    {f.evidence_event_id ? (
                      <Link href={`/s/${id}?focus=${f.evidence_event_id}`} className="hover:underline">{f.title}</Link>
                    ) : (
                      <span>{f.title}</span>
                    )}
                    {f.status !== "open" && <span className="text-xs text-muted-foreground">({f.status})</span>}
                  </li>
                ))}
              </ul>
            )}
          </section>
        )}

        {mainRows.length === 0 && orphans.length === 0 ? (
          <p className="text-center text-sm text-muted-foreground">No messages recorded for this session.</p>
        ) : (
          <Timeline rows={mainRows} subagents={subagents} focus={focus} />
        )}

        {orphans.map((o, i) => (
          <section key={i} className="mt-10 space-y-3">
            <h2 className="text-xs font-medium tracking-wide text-muted-foreground uppercase">Subagent not linked to a call · {o.label}</h2>
            <div className="border-l-2 pl-4"><Timeline rows={o.rows} subagents={subagents} depth={1} focus={focus} /></div>
          </section>
        ))}
      </div>
    </div>
  )
}

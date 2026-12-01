"use client"

import Link from "next/link"
import { useMemo, useState } from "react"
import { History, Link2, Search } from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { ago, Spark, Stat } from "@/components/tools-view"
import type { SkillCard, SkillsData } from "@/lib/skills-dashboard"
import { cn } from "@/lib/utils"

const n = (v: number) => v.toLocaleString()
const used30 = (s: SkillCard) => s.daily.reduce((a, b) => a + b, 0)

const FILTERS = { all: "All", used: "Used", unused: "Never used", findings: "Open findings" } as const
const SORTS = { uses: "Most used", recent: "Recently used", name: "Name" } as const
type Filter = keyof typeof FILTERS
type Sort = keyof typeof SORTS
const COLS = "sm:grid-cols-[minmax(0,1fr)_6rem_4rem_5.5rem_8rem]"

const PROPOSAL = { open: "Update to review", accepted: "Ready to apply", applied: "Update applied" } as Record<string, string>

// Where a row goes: the skill's proposal, else its findings in Insights.
const target = (s: SkillCard) =>
  s.proposal ? `/insights/proposals/${s.proposal.id}` : s.findings ? `/insights?tab=findings&skill=${encodeURIComponent(s.name)}` : null

function SkillRow({ s, now }: { s: SkillCard; now: number }) {
  const href = target(s)
  const label = s.proposal ? PROPOSAL[s.proposal.status] : s.openFindings ? `${s.openFindings} open finding${s.openFindings === 1 ? "" : "s"}` : null
  return (
    <li className={cn("relative grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-1 px-4 py-3", COLS, href && "hover:bg-muted/50")}>
      <div className="min-w-0">
        <div className="flex items-center gap-1.5">
          {/* The name's link covers the whole row; the last-used link sits above it. */}
          {href ? <Link href={href} className="truncate font-mono text-sm after:absolute after:inset-0 focus-visible:underline focus-visible:outline-none">{s.name}</Link>
            : <span className="truncate font-mono text-sm">{s.name}</span>}
          {s.linkedTo && <span title={`Symlink to ${s.linkedTo}`} className="relative shrink-0 text-muted-foreground"><Link2 className="size-3.5" /><span className="sr-only">Linked from {s.linkedTo}</span></span>}
        </div>
        <p className={cn("truncate text-xs", s.description ? "text-muted-foreground" : "text-destructive")} title={s.description ?? undefined}>
          {s.description ?? "No frontmatter at the top of SKILL.md, so Claude can't tell when to use it."}
        </p>
      </div>
      <div className="hidden sm:block"><Spark daily={s.daily} /></div>
      <div className="text-right text-sm tabular-nums" title={`${n(used30(s))} in the last 30 days${s.byYou ? `, ${n(s.byYou)} by you` : ""}`}>
        {s.uses ? n(s.uses) : <span className="text-muted-foreground">0</span>}
      </div>
      <div className="col-span-2 text-xs text-muted-foreground sm:col-span-1">
        {s.lastSession ? <Link href={`/s/${s.lastSession.id}`} title={s.lastSession.title} className="relative z-10 hover:text-foreground hover:underline">{ago(s.last, now)}</Link> : "never"}
        {label && <span className="sm:hidden"> · {label}</span>}
      </div>
      <div className="hidden min-w-0 sm:block">
        {label && <Badge variant={s.proposal?.status === "applied" || !s.proposal ? "secondary" : "default"} className="max-w-full truncate">{label}</Badge>}
        {s.proposal && s.openFindings > 0 && <div className="mt-0.5 text-xs text-muted-foreground">{s.openFindings} open finding{s.openFindings === 1 ? "" : "s"}</div>}
      </div>
    </li>
  )
}

export function SkillsView({ data }: { data: SkillsData }) {
  const [now] = useState(() => Date.now())
  const [query, setQuery] = useState("")
  const [sort, setSort] = useState<Sort>("uses")
  const [filter, setFilter] = useState<Filter>("all")
  const all = data.skills
  const used = all.filter((s) => s.uses > 0).length

  const shown = useMemo(() => {
    const needle = query.trim().toLowerCase()
    const t = (d: string | null) => (d ? new Date(d).getTime() : 0)
    return all
      .filter((s) => !needle || `${s.name} ${s.description ?? ""}`.toLowerCase().includes(needle))
      .filter((s) => filter === "all" || (filter === "used" ? s.uses > 0 : filter === "unused" ? s.uses === 0 : s.openFindings > 0))
      .sort((a, b) => sort === "name" ? a.name.localeCompare(b.name) : sort === "recent" ? t(b.last) - t(a.last) : b.uses - a.uses || t(b.last) - t(a.last))
  }, [all, query, sort, filter])

  return (
    <div className="mx-auto w-full max-w-6xl space-y-8 px-4 py-6 sm:px-6 lg:px-10">
      <div className="flex flex-wrap items-center gap-2">
        <p className="min-w-0 basis-full text-sm text-muted-foreground sm:flex-1 sm:basis-auto">Every skill in <code className="font-mono">~/.claude/skills</code> and how it&apos;s used. Hindsight keeps a snapshot of the folder before every change.</p>
        <Button variant="outline" size="sm" nativeButton={false} render={<Link href="/skills/snapshots" />}><History className="size-3.5" />Snapshots ({n(data.snapshots)})</Button>
      </div>

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label="Installed" value={n(all.length)} sub="in ~/.claude/skills" />
        <Stat label="Used in the last 30 days" value={n(all.filter((s) => used30(s) > 0).length)} sub={`${n(used)} ever used`} />
        <Stat label="Never used" value={n(all.length - used)} sub="Fix or remove" />
        <Stat label="Open findings" value={n(all.reduce((a, s) => a + s.openFindings, 0))} sub={<Link href="/insights" className="underline-offset-4 hover:underline">Review in Insights</Link>} />
      </div>

      <section className="space-y-3">
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative w-full sm:w-64">
            <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input className="pl-8" placeholder="Filter skills" value={query} onChange={(e) => setQuery(e.target.value)} aria-label="Filter skills" />
          </div>
          <div className="flex flex-wrap gap-1" role="group" aria-label="Show">
            {(Object.keys(FILTERS) as Filter[]).map((k) => (
              <button key={k} type="button" aria-pressed={filter === k} onClick={() => setFilter(k)}
                className={cn("rounded-full border px-3 py-1 text-xs", filter === k ? "border-foreground bg-foreground text-background" : "text-muted-foreground hover:text-foreground")}>
                {FILTERS[k]}
              </button>
            ))}
          </div>
          <select value={sort} onChange={(e) => setSort(e.target.value as Sort)} aria-label="Sort" className="ml-auto rounded-md border bg-background px-2 py-1 text-xs">
            {(Object.keys(SORTS) as Sort[]).map((k) => <option key={k} value={k}>{SORTS[k]}</option>)}
          </select>
        </div>
        {shown.length ? (
          <ul className="divide-y rounded-xl border bg-card">
            <li className={cn("hidden gap-x-4 px-4 py-2 text-xs text-muted-foreground sm:grid", COLS)} aria-hidden>
              <span>Skill</span><span>30 days</span><span className="text-right">Uses</span><span>Last used</span><span>Insights</span>
            </li>
            {shown.map((s) => <SkillRow key={s.name} s={s} now={now} />)}
          </ul>
        ) : (
          <p className="rounded-xl border border-dashed p-8 text-center text-sm text-muted-foreground">{all.length ? "No skills match." : "No skills in ~/.claude/skills yet."}</p>
        )}
      </section>

      {data.others.length > 0 && (
        <section className="space-y-3">
          <div>
            <h2 className="text-lg font-semibold">Other skills Claude used</h2>
            <p className="text-sm text-muted-foreground">From plugins, project folders and Claude Code itself, or since removed.</p>
          </div>
          <ul className="divide-y rounded-xl border bg-card">
            {data.others.map((o) => (
              <li key={o.name} className="flex items-center gap-3 px-4 py-2 text-sm">
                <span className="min-w-0 flex-1 truncate font-mono text-xs" title={o.dir ?? undefined}>{o.name}</span>
                <Badge variant="outline">{o.from}</Badge>
                <span className="w-10 text-right tabular-nums">{n(o.uses)}</span>
                <span className="w-20 text-xs text-muted-foreground">{ago(o.last, now)}</span>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  )
}

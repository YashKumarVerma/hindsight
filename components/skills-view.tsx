"use client"

import Link from "next/link"
import { useMemo, useState } from "react"
import { History, Link2, Search, Sparkles } from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { Input } from "@/components/ui/input"
import { ago, Spark, Stat } from "@/components/tools-view"
import type { SkillCard, SkillsData } from "@/lib/skills-dashboard"
import { cn } from "@/lib/utils"

const n = (v: number) => v.toLocaleString()
const kb = (b: number) => (b < 1e6 ? `${Math.max(1, Math.round(b / 1e3))} KB` : `${(b / 1e6).toLocaleString(undefined, { maximumFractionDigits: 1 })} MB`)
const used30 = (s: SkillCard) => s.daily.reduce((a, b) => a + b, 0)

const SORTS = { uses: "Most used", recent: "Recently used", name: "Name", edited: "Recently edited" } as const
const FILTERS = { all: "All", used: "Used", unused: "Never used", findings: "Open findings" } as const
type Sort = keyof typeof SORTS
type Filter = keyof typeof FILTERS

function Chips<T extends string>({ value, options, onChange, label }: { value: T; options: Record<T, string>; onChange: (v: T) => void; label: string }) {
  return (
    <div className="flex flex-wrap gap-1" role="group" aria-label={label}>
      {(Object.keys(options) as T[]).map((k) => (
        <button key={k} type="button" aria-pressed={value === k} onClick={() => onChange(k)}
          className={cn("rounded-full border px-3 py-1 text-xs", value === k ? "border-foreground bg-foreground text-background" : "text-muted-foreground hover:text-foreground")}>
          {options[k]}
        </button>
      ))}
    </div>
  )
}

function Card({ s, now }: { s: SkillCard; now: number }) {
  const pending = (s.proposals.proposed ?? 0) + (s.proposals.accepted ?? 0)
  return (
    <div className="flex min-w-0 flex-col gap-3 rounded-xl border bg-card p-4">
      <div className="flex items-start gap-2">
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5">
            <h3 className="truncate font-mono text-sm font-medium">{s.name}</h3>
            {s.linkedTo && <span title={`Symlink to ${s.linkedTo}`} className="shrink-0 text-muted-foreground"><Link2 className="size-3.5" /><span className="sr-only">Linked from {s.linkedTo}</span></span>}
          </div>
          <p className="mt-1 line-clamp-2 text-xs text-muted-foreground" title={s.description ?? undefined}>{s.description ?? <span className="text-destructive">No frontmatter at the top of SKILL.md, so Claude can&apos;t tell when to use it.</span>}</p>
        </div>
        <Spark daily={s.daily} />
      </div>
      <dl className="grid grid-cols-3 gap-2 text-xs">
        <div><dt className="text-muted-foreground">Uses</dt><dd className="text-base font-semibold tabular-nums">{n(s.uses)}</dd></div>
        <div><dt className="text-muted-foreground">Last 30 days</dt><dd className="text-base font-semibold tabular-nums">{n(used30(s))}</dd></div>
        <div><dt className="text-muted-foreground">Last used</dt><dd className="text-base font-semibold tabular-nums">{s.last ? ago(s.last, now) : "never"}</dd></div>
      </dl>
      {s.lastSession && (
        <Link href={`/s/${s.lastSession.id}`} className="truncate text-xs text-muted-foreground underline-offset-4 hover:text-foreground hover:underline">
          Last in “{s.lastSession.title}”
        </Link>
      )}
      <div className="mt-auto flex flex-wrap items-center gap-1.5 border-t pt-3 text-xs text-muted-foreground">
        {s.uses > 0 && <span>{n(s.sessions)} conversation{s.sessions === 1 ? "" : "s"}{s.byYou > 0 && ` · ${n(s.byYou)} by you`}</span>}
        <span className="ml-auto tabular-nums">{n(s.files)} file{s.files === 1 ? "" : "s"} · {kb(s.bytes)}</span>
      </div>
      {(s.openFindings > 0 || pending > 0 || s.proposals.applied || s.versions > 0) && (
        <div className="flex flex-wrap gap-1.5">
          {s.openFindings > 0 && <Badge variant="secondary" render={<Link href="/insights" />}><Sparkles className="size-3" />{s.openFindings} open finding{s.openFindings === 1 ? "" : "s"}</Badge>}
          {pending > 0 && <Badge variant="secondary" render={<Link href="/insights" />}>{pending} proposal{pending === 1 ? "" : "s"} to review</Badge>}
          {!!s.proposals.applied && <Badge variant="outline">{s.proposals.applied} applied</Badge>}
          {s.versions > 0 && <Badge variant="outline" render={<Link href="/settings#skill-snapshots" />}><History className="size-3" />{s.versions} version{s.versions === 1 ? "" : "s"}</Badge>}
        </div>
      )}
    </div>
  )
}

export function SkillsView({ data }: { data: SkillsData }) {
  const [now] = useState(() => Date.now())
  const [query, setQuery] = useState("")
  const [sort, setSort] = useState<Sort>("uses")
  const [filter, setFilter] = useState<Filter>("all")
  const all = data.skills
  const used = all.filter((s) => s.uses > 0).length
  const active = all.filter((s) => used30(s) > 0).length
  const open = all.reduce((a, s) => a + s.openFindings, 0)
  const uses = all.reduce((a, s) => a + s.uses, 0)
  const byYou = all.reduce((a, s) => a + s.byYou, 0)

  const shown = useMemo(() => {
    const needle = query.trim().toLowerCase()
    const t = (d: string | null) => (d ? new Date(d).getTime() : 0)
    return all
      .filter((s) => !needle || `${s.name} ${s.description ?? ""}`.toLowerCase().includes(needle))
      .filter((s) => filter === "all" || (filter === "used" ? s.uses > 0 : filter === "unused" ? s.uses === 0 : s.openFindings > 0))
      .sort((a, b) => sort === "name" ? a.name.localeCompare(b.name) : sort === "recent" ? t(b.last) - t(a.last) : sort === "edited" ? t(b.edited) - t(a.edited) : b.uses - a.uses || t(b.last) - t(a.last))
  }, [all, query, sort, filter])

  return (
    <div className="mx-auto w-full max-w-7xl space-y-8 px-4 py-6 sm:px-6 lg:px-10">
      <p className="max-w-3xl text-sm text-muted-foreground">
        Every skill in <code className="font-mono">~/.claude/skills</code>, with how often Claude (or you, with <code className="font-mono">/name</code>) loaded it, what the analyser found, and how many versions Hindsight has kept.
      </p>

      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 lg:grid-cols-5">
        <Stat label="Installed" value={n(all.length)} sub={`${all.filter((s) => s.linkedTo).length} linked from elsewhere`} />
        <Stat label="Used in the last 30 days" value={n(active)} sub={`${n(used)} ever used`} />
        <Stat label="Never used" value={n(all.length - used)} sub="Candidates to fix or remove" />
        <Stat label="Times loaded" value={n(uses)} sub={`${n(byYou)} by you with /name`} />
        <Stat label="Open findings" value={n(open)} sub={<Link href="/insights" className="underline-offset-4 hover:underline">Review in Insights</Link>} />
      </div>

      <section className="space-y-4">
        <div className="flex flex-wrap items-center gap-3">
          <div className="relative w-full max-w-xs">
            <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input className="pl-8" placeholder="Filter by name or description" value={query} onChange={(e) => setQuery(e.target.value)} aria-label="Filter skills" />
          </div>
          <Chips label="Show" value={filter} options={FILTERS} onChange={setFilter} />
          <div className="flex items-center gap-2 lg:ml-auto">
            <span className="text-xs text-muted-foreground">Sort</span>
            <Chips label="Sort" value={sort} options={SORTS} onChange={setSort} />
          </div>
        </div>
        {shown.length ? (
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
            {shown.map((s) => <Card key={s.name} s={s} now={now} />)}
          </div>
        ) : (
          <p className="rounded-xl border border-dashed p-8 text-center text-sm text-muted-foreground">
            {all.length ? "No skills match." : "No skills in ~/.claude/skills yet. Approve a new-skill proposal in Insights to add one."}
          </p>
        )}
      </section>

      {data.others.length > 0 && (
        <section className="space-y-3">
          <div>
            <h2 className="text-lg font-semibold">Other skills Claude used</h2>
            <p className="text-sm text-muted-foreground">From plugins, project folders and Claude Code itself, or since removed from <code className="font-mono">~/.claude/skills</code>.</p>
          </div>
          <div className="overflow-x-auto rounded-xl border bg-card">
            <table className="w-full text-sm">
              <thead className="text-left text-xs text-muted-foreground">
                <tr><th className="px-4 py-2 font-normal">Skill</th><th className="px-4 py-2 font-normal">From</th><th className="px-4 py-2 text-right font-normal">Uses</th><th className="px-4 py-2 font-normal">Last used</th></tr>
              </thead>
              <tbody className="divide-y">
                {data.others.map((o) => (
                  <tr key={o.name}>
                    <td className="max-w-64 truncate px-4 py-2 font-mono text-xs" title={o.dir ?? undefined}>{o.name}</td>
                    <td className="px-4 py-2"><Badge variant="outline">{o.from}</Badge></td>
                    <td className="px-4 py-2 text-right tabular-nums">{n(o.uses)}</td>
                    <td className="px-4 py-2 text-xs text-muted-foreground">
                      {o.lastSession ? <Link href={`/s/${o.lastSession.id}`} className="hover:text-foreground hover:underline">{ago(o.last, now)}</Link> : ago(o.last, now)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </div>
  )
}

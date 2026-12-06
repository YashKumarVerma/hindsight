import Link from "next/link"
import { connection } from "next/server"
import { SidebarTrigger } from "@/components/ui/sidebar"
import { Badge } from "@/components/ui/badge"
import { CalendarHeatmap, DailyChart, PunchCard } from "@/components/activity-charts"
import { getActivity, getOverview } from "@/lib/queries"
import { claudeBin } from "@/lib/claude-bin"

const n = (v: number | null) => Math.round(v ?? 0).toLocaleString()
const compact = (v: number) => Intl.NumberFormat("en", { notation: "compact", maximumFractionDigits: 1 }).format(v)
const pct = (v: number) => `${Math.round(v * 100)}%`
const zoneName = (tz: string) =>
  new Intl.DateTimeFormat(undefined, { timeZone: tz, timeZoneName: "long" }).formatToParts().find((p) => p.type === "timeZoneName")?.value ?? tz
const date = (d: string) => new Date(`${d}T00:00:00`).toLocaleDateString(undefined, { day: "numeric", month: "short" })
const hour = (h: number) => `${h % 12 || 12} ${h < 12 ? "am" : "pm"}`
const DOW = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"]

function Card({ title, note, children, className }: { title: string; note?: string; children: React.ReactNode; className?: string }) {
  return (
    <section className={`min-w-0 space-y-4 rounded-xl border bg-card p-4 ${className ?? ""}`}>
      <div>
        <h3 className="text-sm font-medium">{title}</h3>
        {note && <p className="text-xs text-muted-foreground">{note}</p>}
      </div>
      {children}
    </section>
  )
}

function BarList({ rows }: { rows: { label: string; value: number; display: string; mono?: boolean }[] }) {
  const max = Math.max(...rows.map((r) => r.value), 1)
  return (
    <ul className="space-y-2.5">
      {rows.map((r) => (
        <li key={r.label} className="space-y-1" title={`${r.label}: ${r.display}`}>
          <div className="flex justify-between gap-2 text-sm">
            <span className={`truncate ${r.mono ? "font-mono text-xs" : ""}`}>{r.label}</span>
            <span className="shrink-0 text-muted-foreground tabular-nums">{r.display}</span>
          </div>
          <div className="h-1.5 rounded-full bg-muted">
            <div className="h-1.5 rounded-full bg-[var(--viz-bar)]" style={{ width: `${(r.value / max) * 100}%` }} />
          </div>
        </li>
      ))}
    </ul>
  )
}

export default async function Home() {
  await connection() // never prerender at build: that would bake the builder's history into the build
  const [o, a] = await Promise.all([getOverview(), getActivity()])
  const days = a.daily
  const active = days.filter((d) => d.prompts > 0)
  const totalPrompts = active.reduce((s, d) => s + d.prompts, 0)

  let streak = { len: 0, end: "" }
  let run = 0
  for (const d of days) {
    run = d.prompts > 0 ? run + 1 : 0
    if (run > streak.len) streak = { len: run, end: d.day }
  }
  const streakStart = streak.end ? days[days.findIndex((d) => d.day === streak.end) - streak.len + 1]?.day : ""
  const busiest = active.reduce<(typeof days)[number] | null>((b, d) => (!b || d.prompts > b.prompts ? d : b), null)
  const byHour = Array.from({ length: 24 }, (_, h) => a.punch.filter((p) => p.hour === h).reduce((s, p) => s + p.prompts, 0))
  const peakHour = byHour.indexOf(Math.max(...byHour))
  const byDow = Array.from({ length: 7 }, (_, d) => a.punch.filter((p) => p.dow === d + 1).reduce((s, p) => s + p.prompts, 0))
  const peakDow = byDow.indexOf(Math.max(...byDow))
  const night = a.punch.filter((p) => p.hour >= 22 || p.hour < 5).reduce((s, p) => s + p.prompts, 0)
  const weekend = byDow[5] + byDow[6]
  const inputTotal = a.tokens.input + a.tokens.cache_read + a.tokens.cache_write
  const modelOut = a.models.reduce((s, m) => s + m.output_tokens, 0)

  // Models under 1% of output fold into one row so the list isn't a column of 0%s.
  const major = a.models.filter((m) => modelOut && m.output_tokens / modelOut >= 0.01)
  const minor = a.models.filter((m) => !major.includes(m))
  const models = [
    ...major.map((m) => ({ label: m.model.replace(/^claude-/, ""), value: m.output_tokens, display: pct(m.output_tokens / modelOut), mono: true })),
    ...(minor.length ? [{ label: `${minor.length} others`, value: minor.reduce((s, m) => s + m.output_tokens, 0), display: "<1% each" }] : []),
  ]

  const tiles = [
    { label: "Conversations", value: n(o.sessions) },
    { label: "Prompts you typed", value: n(o.prompts) },
    { label: "Active days", value: `${active.length}`, sub: `of ${days.length} since you started` },
    { label: "Lines changed", value: `+${compact(a.lines.added)}`, sub: `−${n(a.lines.removed)} removed` },
    { label: "Output tokens", value: compact(a.tokens.output), sub: `${compact(a.tokens.thinking)} of them thinking` },
    { label: "Cost (USD, as recorded)", value: `$${o.cost_usd.toFixed(2)}`, sub: active.length ? `$${(o.cost_usd / active.length).toFixed(2)} per active day` : undefined },
  ]

  const facts = [
    busiest && { big: n(busiest.prompts), text: <>prompts on your busiest day, {date(busiest.day)}, with {n(busiest.tool_calls)} tool calls behind them.</> },
    streak.len > 1 && { big: `${streak.len} days`, text: <>your longest run of back-to-back days, {date(streakStart)} to {date(streak.end)}.</> },
    { big: hour(peakHour), text: <>is your peak hour, and {DOW[peakDow]} your busiest day of the week.</> },
    totalPrompts > 0 && { big: pct(night / totalPrompts), text: <>of your prompts were sent between 10 pm and 5 am. {pct(weekend / totalPrompts)} landed on a weekend.</> },
    o.prompts > 0 && { big: `${(o.tool_calls / o.prompts).toFixed(1)}×`, text: <>tool calls for every prompt you typed. One line from you sets off a lot of work.</> },
    a.words.yours > 0 && { big: `${(a.words.claude / a.words.yours).toFixed(1)}×`, text: <>more words from Claude than from you: {compact(a.words.claude)} against your {compact(a.words.yours)}.</> },
    inputTotal > 0 && { big: pct(a.tokens.cache_read / inputTotal), text: <>of input came from the prompt cache: {compact(a.tokens.cache_read)} tokens Claude didn&apos;t have to read fresh.</> },
    a.biggest && { big: n(a.biggest.prompts), text: <>prompts in your longest conversation, <Link className="underline underline-offset-4 hover:text-foreground" href={`/s/${a.biggest.session_id}`}>{a.biggest.title}</Link>.</> },
    a.busiest_tools && a.busiest_tools.session_id !== a.biggest?.session_id && { big: n(a.busiest_tools.tool_calls), text: <>tool calls in one conversation, <Link className="underline underline-offset-4 hover:text-foreground" href={`/s/${a.busiest_tools.session_id}`}>{a.busiest_tools.title}</Link>.</> },
  ].filter(Boolean) as { big: string; text: React.ReactNode }[]

  return (
    <div className="flex min-h-svh flex-col">
      <header className="flex items-center gap-2 border-b px-4 py-2.5">
        <SidebarTrigger />
        <h1 className="text-sm font-medium">Dashboard</h1>
        {o.last_ingest && (
          <span className="ml-auto text-xs text-muted-foreground">
            Last ingest {new Date(o.last_ingest).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })}
          </span>
        )}
      </header>
      <div className="mx-auto w-full max-w-6xl space-y-6 px-4 py-8 sm:px-6 lg:px-10">
        <div>
          <h2 className="text-2xl font-semibold tracking-tight">Your Claude Code conversations</h2>
          <p className="mt-1 text-sm text-muted-foreground">
            {days.length ? `${date(days[0].day)} to ${date(days[days.length - 1].day)}, in ${zoneName(a.tz)}.` : "No conversations yet."}
          </p>
        </div>
        {(!o.sessions || !claudeBin()) && (
          <Link href="/setup" className="block rounded-xl border border-amber-600/40 bg-amber-500/5 p-4 text-sm hover:bg-amber-500/10">
            <span className="font-medium">{o.sessions ? "Claude Code wasn't found, so analysis won't run." : "New here? Nothing is synced yet."}</span>{" "}
            <span className="text-muted-foreground">Open Setup to check what&apos;s missing and see how Hindsight works →</span>
          </Link>
        )}

        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
          {tiles.map((t) => (
            <div key={t.label} className="rounded-xl border bg-card p-4">
              <div className="text-2xl font-semibold tabular-nums">{t.value}</div>
              <div className="text-xs text-muted-foreground">{t.label}</div>
              {t.sub && <div className="mt-1 text-[11px] text-muted-foreground/80">{t.sub}</div>}
            </div>
          ))}
        </div>

        <Card title="Every day with Claude Code" note="Prompts you typed each day. Hover a day for details.">
          <CalendarHeatmap daily={days} />
        </Card>

        <Card title="Activity over time" note="One bar per day. Cost and lines changed count on the day a conversation started.">
          <DailyChart daily={days} />
        </Card>

        <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
          <Card title="When you work" note="Prompts by weekday and hour. The bars on top add up each hour.">
            <PunchCard punch={a.punch} />
          </Card>
          <Card title="Highlights">
            <ul className="grid gap-x-6 gap-y-4 sm:grid-cols-2">
              {facts.map((f, i) => (
                <li key={i}>
                  <div className="text-xl font-semibold tabular-nums">{f.big}</div>
                  <p className="text-sm text-muted-foreground">{f.text}</p>
                </li>
              ))}
            </ul>
          </Card>
        </div>

        <div className="grid gap-6 md:grid-cols-2 lg:grid-cols-3">
          <Card title="Projects" note="By prompts you typed">
            <BarList rows={a.projects.map((p) => ({ label: p.project.replace(/^-Users-[^-]+-/, "").replace(/^Desktop-work-repos-/, ""), value: p.prompts, display: `${n(p.prompts)} · ${p.sessions} conv.`, mono: true }))} />
          </Card>
          <Card title="Models" note="Share of output tokens">
            <BarList rows={models} />
          </Card>
          <Card title="Most used tools" note="Calls, with errors">
            <BarList rows={o.tools.slice(0, 8).map((t) => ({ label: t.tool_name, value: t.calls, display: `${n(t.calls)}${t.errors ? ` · ${n(t.errors)} err` : ""}`, mono: true }))} />
          </Card>
        </div>

        <Card title="Most used skills">
          <ul className="grid gap-x-6 sm:grid-cols-2">
            {o.topSkills.map((s) => (
              <li key={s.skill_name} className="flex items-center gap-2 border-b py-2 text-sm last:border-b-0">
                <span className="truncate">{s.skill_name}</span>
                <Badge variant={s.is_user_skill ? "default" : "secondary"}>{s.is_user_skill ? "yours" : "plugin / built-in"}</Badge>
                <span className="ml-auto tabular-nums text-muted-foreground">{s.n}</span>
              </li>
            ))}
          </ul>
        </Card>
      </div>
    </div>
  )
}

import { SidebarTrigger } from "@/components/ui/sidebar"
import { Badge } from "@/components/ui/badge"
import { getOverview } from "@/lib/queries"

const n = (v: number | null) => Math.round(v ?? 0).toLocaleString("en-IN")

export default async function Home() {
  const o = await getOverview()
  const stats = [
    ["Conversations", n(o.sessions)],
    ["Prompts you typed", n(o.prompts)],
    ["Tool calls", n(o.tool_calls)],
    ["Skill loads", n(o.skills)],
    ["Output tokens", n(o.output_tokens)],
    ["Cost (USD, as recorded)", `$${o.cost_usd.toFixed(2)}`],
  ]
  const maxCalls = o.tools[0]?.calls ?? 1
  return (
    <div className="flex min-h-svh flex-col">
      <header className="flex items-center gap-2 border-b px-4 py-2.5">
        <SidebarTrigger />
        <h1 className="text-sm font-medium">Overview</h1>
        {o.last_ingest && (
          <span className="ml-auto text-xs text-muted-foreground">
            Last ingest {new Date(o.last_ingest).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" })}
          </span>
        )}
      </header>
      <div className="mx-auto w-full max-w-4xl space-y-8 px-4 py-8">
        <div>
          <h2 className="text-2xl font-semibold tracking-tight">Your Claude Code conversations</h2>
          <p className="mt-1 text-sm text-muted-foreground">
            {o.first_at ? `Since ${new Date(o.first_at).toLocaleDateString("en-IN", { dateStyle: "long" })}. ` : ""}
            Pick a conversation on the left. Re-run <code className="font-mono">db/ingest.sh</code> to pull in new ones.
          </p>
        </div>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
          {stats.map(([label, value]) => (
            <div key={label} className="rounded-xl border bg-card p-4">
              <div className="text-2xl font-semibold tabular-nums">{value}</div>
              <div className="text-xs text-muted-foreground">{label}</div>
            </div>
          ))}
        </div>
        <div className="grid gap-6 md:grid-cols-2">
          <section className="space-y-3">
            <h3 className="text-sm font-medium">Most used tools</h3>
            <div className="space-y-2">
              {o.tools.map((t) => (
                <div key={t.tool_name} className="space-y-1">
                  <div className="flex justify-between gap-2 text-sm">
                    <span className="truncate font-mono text-xs">{t.tool_name}</span>
                    <span className="shrink-0 tabular-nums text-muted-foreground">
                      {n(t.calls)}{t.errors > 0 && <span className="text-destructive"> · {n(t.errors)} err</span>}
                    </span>
                  </div>
                  <div className="h-1.5 rounded-full bg-muted">
                    <div className="h-1.5 rounded-full bg-primary" style={{ width: `${(t.calls / maxCalls) * 100}%` }} />
                  </div>
                </div>
              ))}
            </div>
          </section>
          <section className="space-y-3">
            <h3 className="text-sm font-medium">Most used skills</h3>
            <ul className="divide-y rounded-xl border">
              {o.topSkills.map((s) => (
                <li key={s.skill_name} className="flex items-center gap-2 px-3 py-2 text-sm">
                  <span className="truncate">{s.skill_name}</span>
                  <Badge variant={s.is_user_skill ? "default" : "secondary"}>{s.is_user_skill ? "yours" : "plugin / built-in"}</Badge>
                  <span className="ml-auto tabular-nums text-muted-foreground">{s.n}</span>
                </li>
              ))}
            </ul>
          </section>
        </div>
      </div>
    </div>
  )
}

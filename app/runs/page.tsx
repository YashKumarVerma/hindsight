import { Badge } from "@/components/ui/badge"
import { SidebarTrigger } from "@/components/ui/sidebar"
import { listRuns } from "@/lib/queries"

const fmt = (d: Date | null) => (d ? d.toLocaleString("en-IN", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", second: "2-digit" }) : "—")
const num = (n: number | null) => (n == null ? "—" : n.toLocaleString("en-IN"))
const statusVariant = { success: "secondary", running: "outline", failed: "destructive", interrupted: "destructive" } as const

export default async function RunsPage() {
  const runs = await listRuns(100)
  return (
    <div className="flex min-h-svh flex-col">
      <header className="flex items-center gap-2 border-b px-4 py-2.5">
        <SidebarTrigger />
        <h1 className="text-sm font-medium">Sync history</h1>
      </header>
      <div className="mx-auto w-full max-w-5xl space-y-4 px-4 py-6">
        <p className="text-sm text-muted-foreground">
          Every ingest of <code className="font-mono">~/.claude/projects</code>. The nightly launchd job runs at 02:00 (or on wake if the Mac was asleep).
          Logs: <code className="font-mono">~/Library/Logs/claude-history-ingest.log</code>.
        </p>
        <div className="overflow-x-auto rounded-xl border">
          <table className="w-full text-sm">
            <thead className="bg-muted/50 text-left text-xs text-muted-foreground">
              <tr>
                {["Run", "Started", "Source", "Status", "Took", "Files", "Lines", "Invalid", "New events", "Changed"].map((h) => (
                  <th key={h} className="px-3 py-2 font-medium whitespace-nowrap">{h}</th>
                ))}
              </tr>
            </thead>
            <tbody className="tabular-nums">
              {runs.map((r) => (
                <tr key={r.run_id} className="border-t align-top">
                  <td className="px-3 py-2 text-muted-foreground">#{r.run_id}</td>
                  <td className="px-3 py-2 whitespace-nowrap">{fmt(r.started_at)}</td>
                  <td className="px-3 py-2"><Badge variant="outline">{r.source}</Badge></td>
                  <td className="px-3 py-2">
                    <Badge variant={statusVariant[r.status]}>{r.status}</Badge>
                    {r.error && <pre className="mt-1.5 max-w-md font-mono text-xs whitespace-pre-wrap text-destructive">{r.error.trim().split("\n").slice(-4).join("\n")}</pre>}
                  </td>
                  <td className="px-3 py-2 whitespace-nowrap">{r.seconds == null ? "—" : `${r.seconds.toFixed(1)} s`}</td>
                  <td className="px-3 py-2">{num(r.files_seen)}</td>
                  <td className="px-3 py-2">{num(r.lines_seen)}</td>
                  <td className="px-3 py-2">{num(r.lines_invalid)}</td>
                  <td className="px-3 py-2">{num(r.events_inserted)}</td>
                  <td className="px-3 py-2">{num(r.events_updated)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  )
}

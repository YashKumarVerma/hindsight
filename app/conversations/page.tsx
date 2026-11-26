import { SidebarTrigger } from "@/components/ui/sidebar"
import { DashboardTable } from "@/components/dashboard-table"
import { q } from "@/lib/db"
import { listDashboard } from "@/lib/queries"

export default async function ConversationsPage() {
  const [rows, [avg]] = await Promise.all([
    listDashboard(),
    q<{ cost: number | null }>(`SELECT avg(cost_usd)::float AS cost FROM claude.analysis_calls WHERE kind = 'session' AND status = 'success' AND cost_usd > 0`),
  ])
  return (
    <div className="flex min-h-svh flex-col">
      <header className="flex items-center gap-2 border-b px-4 py-2.5">
        <SidebarTrigger />
        <h1 className="text-sm font-medium">Conversations</h1>
      </header>
      <DashboardTable rows={rows} avgCost={avg?.cost ?? null} />
    </div>
  )
}

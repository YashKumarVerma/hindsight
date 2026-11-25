import { SidebarTrigger } from "@/components/ui/sidebar"
import { DashboardTable } from "@/components/dashboard-table"
import { listDashboard } from "@/lib/queries"

export default async function ConversationsPage() {
  const rows = await listDashboard()
  return (
    <div className="flex min-h-svh flex-col">
      <header className="flex items-center gap-2 border-b px-4 py-2.5">
        <SidebarTrigger />
        <h1 className="text-sm font-medium">Conversations</h1>
      </header>
      <DashboardTable rows={rows} />
    </div>
  )
}

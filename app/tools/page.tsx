import { connection } from "next/server"
import { SidebarTrigger } from "@/components/ui/sidebar"
import { ToolsView } from "@/components/tools-view"
import { getToolUsage, getDesignCounts, getDesigning } from "@/lib/tool-usage"

export default async function ToolsPage() {
  await connection() // not at build, like the Dashboard
  const [data, designed, designing] = await Promise.all([getToolUsage(), getDesignCounts(), getDesigning()])
  return (
    <div className="flex min-h-svh flex-col">
      <header className="flex items-center gap-2 border-b px-4 py-2.5">
        <SidebarTrigger />
        <h1 className="text-sm font-medium">Tools</h1>
      </header>
      <ToolsView data={JSON.parse(JSON.stringify(data))} designed={designed} designing={designing} />
    </div>
  )
}

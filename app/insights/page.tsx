import { SidebarTrigger } from "@/components/ui/sidebar"
import { InsightsView } from "@/components/insights-view"
import { getFiveHourReset, getInsights } from "@/lib/queries"
import { getSettings } from "@/lib/settings"

export default async function InsightsPage(props: PageProps<"/insights">) {
  const { tab } = await props.searchParams
  const [data, reset, settings] = await Promise.all([getInsights(), getFiveHourReset(), getSettings()])
  return (
    <div className="flex min-h-svh flex-col">
      <header className="flex items-center gap-2 border-b px-4 py-2.5">
        <SidebarTrigger />
        <h1 className="text-sm font-medium">Insights</h1>
      </header>
      <InsightsView {...data} reset={reset} stopBeforeReset={settings.stopBeforeReset} initialTab={typeof tab === "string" ? tab : undefined} />
    </div>
  )
}

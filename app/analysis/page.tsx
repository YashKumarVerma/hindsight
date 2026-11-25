import { SidebarTrigger } from "@/components/ui/sidebar"
import { AnalysisDashboard } from "@/components/analysis-dashboard"
import { RateLimitCard } from "@/components/rate-limit-card"
import { getAnalysisDashboard, getRateLimits } from "@/lib/queries"

export default async function AnalysisPage() {
  const [data, limits] = await Promise.all([getAnalysisDashboard(), getRateLimits()])
  return (
    <div className="flex min-h-svh flex-col">
      <header className="flex items-center gap-2 border-b px-4 py-2.5">
        <SidebarTrigger />
        <h1 className="text-sm font-medium">Analysis runs</h1>
      </header>
      <div className="mx-auto w-full max-w-6xl px-4 pt-6">
        <RateLimitCard initial={JSON.parse(JSON.stringify(limits))} />
      </div>
      <AnalysisDashboard {...data} />
    </div>
  )
}

import { SidebarTrigger } from "@/components/ui/sidebar"
import { InsightsView } from "@/components/insights-view"
import { BackToChat, chatFrom } from "@/components/back-to-chat"
import { q } from "@/lib/db"
import { getInsights } from "@/lib/queries"
import { getSettings } from "@/lib/settings"
import { resetDeadline } from "@/lib/settings-schema"

export default async function InsightsPage(props: PageProps<"/insights">) {
  const { tab, skill, from: rawFrom } = await props.searchParams
  const from = chatFrom(rawFrom)
  const [data, settings, [w]] = await Promise.all([
    getInsights(),
    getSettings(),
    q<{ five: Date | null; seven: Date | null }>(`SELECT five_hour_resets_at AS five, seven_day_resets_at AS seven FROM claude.rate_limit_snapshots ORDER BY captured_at DESC LIMIT 1`),
  ])
  // Same rule the analyser applies, so the note matches what a batch will do.
  const d = w ? resetDeadline(settings, w.five, w.seven) : null
  const stopNote = d ? d.reason.replace("Stopped before", "Batches stop before") : null
  return (
    <div className="flex min-h-svh flex-col">
      <header className="flex items-center gap-2 border-b px-4 py-2.5">
        <SidebarTrigger />
        <h1 className="text-sm font-medium">Insights</h1>
        <BackToChat from={from} />
      </header>
      <InsightsView {...data} stopNote={stopNote} initialTab={typeof tab === "string" ? tab : undefined} initialSkill={typeof skill === "string" ? skill : undefined} from={from} />
    </div>
  )
}

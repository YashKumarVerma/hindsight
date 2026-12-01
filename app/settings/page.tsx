import { SettingsView } from "@/components/settings-view"
import { SidebarTrigger } from "@/components/ui/sidebar"
import { q } from "@/lib/db"
import { getSettings } from "@/lib/settings"
import { BACKUP_DIR, listBackups, readJob } from "@/lib/backups"
import { configuredUrl, HOME } from "@/lib/local-db"
import { listSnapshots, SKILLS_DIR, SNAPSHOT_DIR } from "@/lib/skill-snapshots"

// Never send the password to the page.
function masked(url: string) {
  try {
    const u = new URL(url)
    if (u.password) u.password = "****"
    return u.toString()
  } catch {
    return "(unreadable connection string)"
  }
}

export default async function SettingsPage() {
  const [settings, [last], [usage]] = await Promise.all([
    getSettings(),
    q<{ at: Date }>(`SELECT max(started_at) AS at FROM claude.ingest_runs WHERE source = 'cron'`),
    q<{ five: number | null; five_resets: Date | null; seven: number | null; seven_resets: Date | null; at: Date }>(`
      SELECT five_hour_utilization::float AS five, five_hour_resets_at AS five_resets, seven_day_utilization::float AS seven, seven_day_resets_at AS seven_resets, captured_at AS at
      FROM claude.rate_limit_snapshots ORDER BY captured_at DESC LIMIT 1`),
  ])
  const url = configuredUrl()
  const database = { url: url ? masked(url) : null, fromEnv: !!process.env.DATABASE_URL, home: HOME, backupDir: BACKUP_DIR, backups: listBackups(), job: readJob() }
  return (
    <div className="flex min-h-svh flex-col">
      <header className="flex items-center gap-2 border-b px-4 py-2.5">
        <SidebarTrigger />
        <h1 className="text-sm font-medium">Settings</h1>
      </header>
      <SettingsView initial={settings} lastNightly={last?.at ? new Date(last.at).toISOString() : null} usage={usage ? JSON.parse(JSON.stringify(usage)) : null} database={database} skills={{ dir: SKILLS_DIR, store: SNAPSHOT_DIR, snapshots: listSnapshots() }} />
    </div>
  )
}

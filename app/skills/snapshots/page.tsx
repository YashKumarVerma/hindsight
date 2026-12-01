import Link from "next/link"
import { connection } from "next/server"
import { SidebarTrigger } from "@/components/ui/sidebar"
import { SnapshotsView } from "@/components/snapshots-view"
import { listSnapshots, SKILLS_DIR, SNAPSHOT_DIR } from "@/lib/skill-snapshots"

export default async function SnapshotsPage() {
  await connection() // reads the snapshot folder on every visit
  return (
    <div className="flex min-h-svh flex-col">
      <header className="flex items-center gap-2 border-b px-4 py-2.5">
        <SidebarTrigger />
        <h1 className="text-sm font-medium"><Link href="/skills" className="text-muted-foreground hover:text-foreground">Skills</Link> / Snapshots</h1>
      </header>
      <SnapshotsView initial={listSnapshots()} dir={SKILLS_DIR} store={SNAPSHOT_DIR} />
    </div>
  )
}

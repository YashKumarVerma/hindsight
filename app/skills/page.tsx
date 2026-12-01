import { connection } from "next/server"
import { SidebarTrigger } from "@/components/ui/sidebar"
import { SkillsView } from "@/components/skills-view"
import { getSkillsData } from "@/lib/skills-dashboard"

export default async function SkillsPage() {
  await connection() // reads ~/.claude/skills on every visit
  const data = await getSkillsData()
  return (
    <div className="flex min-h-svh flex-col">
      <header className="flex items-center gap-2 border-b px-4 py-2.5">
        <SidebarTrigger />
        <h1 className="text-sm font-medium">Skills</h1>
      </header>
      <SkillsView data={data} />
    </div>
  )
}

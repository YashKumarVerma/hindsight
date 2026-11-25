import { notFound } from "next/navigation"
import { SidebarTrigger } from "@/components/ui/sidebar"
import { RunLive } from "@/components/run-live"
import { getRunDetail } from "@/lib/queries"

export default async function RunPage(props: PageProps<"/analysis/runs/[id]">) {
  const { id } = await props.params
  if (!/^\d+$/.test(id)) notFound()
  const detail = await getRunDetail(id)
  if (!detail) notFound()
  return (
    <div className="flex min-h-svh flex-col">
      <header className="flex items-center gap-2 border-b px-4 py-2.5">
        <SidebarTrigger />
        <h1 className="text-sm font-medium">Analysis run #{id}</h1>
      </header>
      <RunLive initial={JSON.parse(JSON.stringify(detail))} />
    </div>
  )
}

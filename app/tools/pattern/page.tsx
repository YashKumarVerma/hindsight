import { notFound } from "next/navigation"
import { PatternView } from "@/components/pattern-view"
import { SidebarTrigger } from "@/components/ui/sidebar"
import { getPatternDetail, getToolProposals, getToolRun } from "@/lib/tool-usage"

export default async function PatternPage(props: PageProps<"/tools/pattern">) {
  const p = (await props.searchParams).p
  const pattern = typeof p === "string" ? p.trim() : ""
  if (!pattern || pattern.length > 200) notFound()
  const [detail, proposals, [run]] = await Promise.all([getPatternDetail(pattern), getToolProposals(pattern), getToolRun(pattern)])
  if (!detail.total && !proposals.length) notFound()
  return (
    <div className="flex min-h-svh flex-col">
      <header className="flex items-center gap-2 border-b px-4 py-2.5">
        <SidebarTrigger />
        <h1 className="text-sm font-medium">Tools › <span className="font-mono">{pattern}</span></h1>
      </header>
      <PatternView d={JSON.parse(JSON.stringify(detail))} proposals={JSON.parse(JSON.stringify(proposals))} run={run ?? null} />
    </div>
  )
}

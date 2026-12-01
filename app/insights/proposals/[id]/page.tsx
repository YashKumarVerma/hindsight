import { notFound } from "next/navigation"
import { SidebarTrigger } from "@/components/ui/sidebar"
import { ProposalView } from "@/components/proposal-view"
import { BackToChat, chatFrom } from "@/components/back-to-chat"
import { getBacktest, getProposal } from "@/lib/queries"

export default async function ProposalPage(props: PageProps<"/insights/proposals/[id]">) {
  const { id } = await props.params
  if (!/^\d+$/.test(id)) notFound()
  const from = chatFrom((await props.searchParams).from)
  const [detail, backtest] = await Promise.all([getProposal(id), getBacktest(id)])
  if (!detail) notFound()
  return (
    <div className="flex min-h-svh flex-col">
      <header className="flex items-center gap-2 border-b px-4 py-2.5">
        <SidebarTrigger />
        <h1 className="text-sm font-medium">Insights</h1>
        <span className="min-w-0 truncate text-sm text-muted-foreground">/ {detail.proposal.name}</span>
        <BackToChat from={from} />
      </header>
      <ProposalView {...JSON.parse(JSON.stringify(detail))} backtest={JSON.parse(JSON.stringify(backtest))} from={from} />
    </div>
  )
}

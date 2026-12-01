import Link from "next/link"
import { notFound } from "next/navigation"
import { ArrowLeft } from "lucide-react"
import { SidebarTrigger } from "@/components/ui/sidebar"
import { BacktestPanel } from "@/components/backtest-panel"
import { BackToChat, chatFrom } from "@/components/back-to-chat"
import { q } from "@/lib/db"
import { getBacktest } from "@/lib/queries"
import { withFrom } from "@/lib/utils"

export default async function BacktestPage(props: PageProps<"/insights/proposals/[id]/backtest">) {
  const { id } = await props.params
  if (!/^\d+$/.test(id)) notFound()
  const from = chatFrom((await props.searchParams).from)
  const [[p], backtest] = await Promise.all([
    q<{ name: string; title: string; kind: string; ready: boolean; rebuilt_at: Date | null }>(
      `SELECT name, title, kind::text, rebuilt_skill_md IS NOT NULL AND rebuilt_base_md IS NOT NULL AS ready, rebuilt_at FROM claude.skill_proposals WHERE proposal_id = $1`, [id]),
    getBacktest(id),
  ])
  if (!p) notFound()
  const back = withFrom(`/insights/proposals/${id}`, from)
  return (
    <div className="flex min-h-svh flex-col">
      <header className="flex items-center gap-2 border-b px-4 py-2.5">
        <SidebarTrigger />
        <h1 className="text-sm font-medium">Insights</h1>
        <span className="min-w-0 truncate text-sm text-muted-foreground">/ <Link href={back} className="hover:text-foreground">{p.name}</Link> / Backtest</span>
        <BackToChat from={from} />
      </header>
      <div className="mx-auto w-full max-w-7xl space-y-6 px-4 py-6">
        <Link href={back} className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"><ArrowLeft className="size-3.5" />Proposal</Link>
        <div className="space-y-1">
          <h2 className="text-2xl font-semibold tracking-tight">Backtest <code className="rounded bg-muted px-2 py-0.5 font-mono text-xl">{p.name}</code></h2>
          <p className="max-w-4xl text-muted-foreground">{p.title}</p>
        </div>
        {p.kind !== "skill_update" ? <p className="text-sm text-muted-foreground">Only updates to an existing skill can be backtested.</p>
          : !p.ready ? <p className="text-sm text-muted-foreground">This proposal has no diff yet. Open it so the diff is built, then backtest.</p>
          : <BacktestPanel proposalId={id} initial={JSON.parse(JSON.stringify(backtest))} rebuiltAt={p.rebuilt_at ? new Date(p.rebuilt_at).toISOString() : null} />}
      </div>
    </div>
  )
}

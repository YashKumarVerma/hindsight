import Link from "next/link"
import { ArrowUpRight } from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { SidebarTrigger } from "@/components/ui/sidebar"
import { getDemo } from "@/lib/demo"

export default async function DemoPage() {
  const items = await getDemo()
  const areas = [...new Set(items.map((i) => i.area))]
  return (
    <div className="flex min-h-svh flex-col">
      <header className="flex items-center gap-2 border-b px-4 py-2.5">
        <SidebarTrigger />
        <h1 className="text-sm font-medium">Demo</h1>
      </header>
      <div className="mx-auto w-full max-w-5xl space-y-8 px-4 py-6 sm:px-6">
        <p className="text-sm text-muted-foreground">
          Every feature and edge case in <code className="font-mono">docs/FEATURES.md</code>, with live examples from your own history. Use it to demo or to take screenshots. Examples are queried fresh on each visit.
        </p>
        <nav className="flex flex-wrap gap-2 text-sm">
          {areas.map((a) => <a key={a} href={`#area-${a}`} className="rounded-full border px-3 py-1 text-muted-foreground hover:text-foreground">{a}</a>)}
        </nav>
        {areas.map((area) => (
          <section key={area} id={`area-${area}`} className="scroll-mt-4 space-y-3">
            <h2 className="text-lg font-semibold">{area}</h2>
            <div className="grid gap-3 md:grid-cols-2">
              {items.filter((i) => i.area === area).map((i) => (
                <article key={i.id} id={i.id} className="scroll-mt-4 space-y-2 rounded-xl border bg-card p-4 target:ring-2 target:ring-[var(--viz-3)]">
                  <div className="flex items-start gap-2">
                    <div className="min-w-0 flex-1">
                      <h3 className="text-sm font-medium">{i.title}</h3>
                      <p className="text-xs text-muted-foreground">{i.show}</p>
                    </div>
                    <Badge variant={i.kind === "edge" ? "outline" : "secondary"}>{i.kind === "edge" ? "edge case" : "feature"}</Badge>
                  </div>
                  {i.href && !i.examples.length && (
                    <Link href={i.href} className="inline-flex items-center gap-1 text-sm font-medium hover:underline"><ArrowUpRight className="size-3.5" />{i.href}</Link>
                  )}
                  {i.examples.length > 0 && (
                    <ul className="divide-y rounded-lg border text-sm">
                      {i.examples.map((e, n) => (
                        <li key={n}>
                          <Link href={e.href} className="flex items-baseline gap-2 px-3 py-1.5 hover:bg-muted/50">
                            <span className="min-w-0 flex-1 truncate">{e.label}</span>
                            {e.note && <span className="max-w-[50%] shrink-0 truncate text-xs text-muted-foreground">{e.note}</span>}
                          </Link>
                        </li>
                      ))}
                    </ul>
                  )}
                  {i.sql && !i.examples.length && !i.error && <p className="text-xs text-muted-foreground">No example in your data yet.</p>}
                  {i.error && <p className="text-xs text-destructive">Query failed: {i.error}</p>}
                </article>
              ))}
            </div>
          </section>
        ))}
      </div>
    </div>
  )
}

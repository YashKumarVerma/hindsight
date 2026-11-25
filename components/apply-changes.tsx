"use client"

import { useMemo, useState } from "react"
import { structuredPatch } from "diff"
import { FilePen, Loader2, RotateCcw, Sparkles, Undo2 } from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible"
import type { Proposal } from "@/lib/queries"
import { cn } from "@/lib/utils"

const fmt = (d: Date | string | null) => (d ? new Date(d).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) : "")
const home = (p: string) => p.replace(/^\/Users\/[^/]+/, "~")

function Diff({ before, after }: { before: string; after: string }) {
  const hunks = useMemo(() => structuredPatch("SKILL.md", "SKILL.md", before, after, "", "", { context: 3 }).hunks, [before, after])
  const added = hunks.reduce((n, h) => n + h.lines.filter((l) => l[0] === "+").length, 0)
  const removed = hunks.reduce((n, h) => n + h.lines.filter((l) => l[0] === "-").length, 0)
  if (!hunks.length) return <p className="text-sm text-muted-foreground">No change to the file.</p>
  return (
    <div className="space-y-1.5">
      <div className="text-xs text-muted-foreground"><span className="text-emerald-700 dark:text-emerald-400">+{added}</span> <span className="text-destructive">−{removed}</span> lines</div>
      <div className="max-h-[36rem] overflow-auto rounded-lg border font-mono text-xs leading-5">
        {hunks.map((h, i) => (
          <div key={i}>
            <div className="sticky top-0 bg-muted px-3 py-0.5 text-muted-foreground">@@ line {h.oldStart} @@</div>
            {h.lines.map((l, j) => (
              <div
                key={j}
                className={cn(
                  "px-3 whitespace-pre-wrap break-words",
                  l[0] === "+" && "bg-emerald-500/15",
                  l[0] === "-" && "bg-destructive/15 text-muted-foreground line-through decoration-destructive/40",
                )}
              >
                <span className="mr-2 select-none opacity-50">{l[0] === " " ? " " : l[0]}</span>{l.slice(1) || " "}
              </div>
            ))}
          </div>
        ))}
      </div>
    </div>
  )
}

function ApplyCard({ p, onChange }: { p: Proposal; onChange: () => void }) {
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const disk = p.disk
  const isNew = p.kind === "new_skill"
  const applied = p.status === "applied"
  const stale = !applied && !!p.rebuilt_skill_md && (isNew ? disk?.text != null : disk?.sha !== p.rebuilt_base_sha)
  const ready = !applied && !!p.rebuilt_skill_md && !stale
  const missing = !isNew && !applied && disk?.text == null

  async function act(action: "rebuild" | "apply" | "undo") {
    setBusy(action)
    setError(null)
    const r = await fetch("/api/skills", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ action, proposal_id: p.proposal_id }) })
    setBusy(null)
    if (r.ok) onChange()
    else setError((await r.json().catch(() => ({}))).error ?? "Something went wrong.")
  }

  return (
    <article className="space-y-3 rounded-xl border bg-card p-4">
      <div className="flex flex-wrap items-start gap-2">
        <div className="min-w-0 flex-1 space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <code className="rounded bg-muted px-1.5 py-0.5 font-mono text-sm font-medium">{p.name}</code>
            <Badge variant="outline">{isNew ? "new skill" : "update"}</Badge>
            {applied && <Badge>applied {fmt(p.applied_at)}</Badge>}
          </div>
          <h3 className="font-medium">{p.title}</h3>
          {disk && (
            <p className="break-all font-mono text-xs text-muted-foreground">
              {home(applied && p.applied_path ? p.applied_path : disk.path)}
              {!applied && disk.realPath !== disk.path && <> → {home(disk.realPath)}</>}
            </p>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          {applied ? (
            <Button size="sm" variant="outline" className="h-7" disabled={!!busy} onClick={() => act("undo")}>
              {busy === "undo" ? <Loader2 className="size-3.5 animate-spin" /> : <Undo2 className="size-3.5" />}Undo
            </Button>
          ) : (
            <>
              {ready && (
                <Button size="sm" className="h-7" disabled={!!busy} onClick={() => act("apply")}>
                  {busy === "apply" ? <Loader2 className="size-3.5 animate-spin" /> : <FilePen className="size-3.5" />}{isNew ? "Create skill" : "Apply to SKILL.md"}
                </Button>
              )}
              <Button size="sm" variant={ready ? "ghost" : "outline"} className="h-7" disabled={!!busy || missing} onClick={() => act("rebuild")}>
                {busy === "rebuild" ? <Loader2 className="size-3.5 animate-spin" /> : p.rebuilt_skill_md ? <RotateCcw className="size-3.5" /> : <Sparkles className="size-3.5" />}
                {busy === "rebuild" ? (isNew ? "Preparing" : "Claude is rebuilding…") : p.rebuilt_skill_md ? "Rebuild again" : isNew ? "Prepare" : "Rebuild SKILL.md"}
              </Button>
            </>
          )}
        </div>
      </div>

      {missing && <p className="text-sm text-destructive">This skill isn&apos;t in ~/.claude/skills, so Hindsight can&apos;t edit it. It may come from a plugin.</p>}
      {!p.rebuilt_skill_md && !missing && (
        <p className="text-sm text-muted-foreground">
          {isNew ? "Prepare shows the draft as the new SKILL.md before anything is written." : "Rebuild asks Claude to merge these edits into your current SKILL.md (one call, usually $0.05 to $0.30). You review the diff before anything is written."}
        </p>
      )}
      {stale && <p className="text-sm text-destructive">{isNew ? "A skill with this name now exists." : "SKILL.md changed since this rebuild."} Rebuild again before applying.</p>}
      {p.rebuilt_summary && !isNew && <p className="text-sm">{p.rebuilt_summary}</p>}
      {busy === "rebuild" && !isNew && <p className="text-sm text-muted-foreground">This takes a minute or two for a long skill. Keep the page open.</p>}

      {p.rebuilt_skill_md && (
        <Collapsible defaultOpen={ready}>
          <CollapsibleTrigger className="text-sm font-medium hover:underline">{applied ? "What was changed" : "Changes to the file"}</CollapsibleTrigger>
          <CollapsibleContent className="mt-2">
            <Diff before={(applied ? p.previous_skill_md : disk?.text) ?? ""} after={p.rebuilt_skill_md} />
          </CollapsibleContent>
        </Collapsible>
      )}
      {error && <p className="text-sm text-destructive">{error}</p>}
    </article>
  )
}

export function ApplyChanges({ proposals, onChange }: { proposals: Proposal[]; onChange: () => void }) {
  const pending = proposals.filter((p) => p.status === "accepted")
  const applied = proposals.filter((p) => p.status === "applied")
  return (
    <div className="space-y-6">
      <p className="text-sm text-muted-foreground">
        Accepted proposals land here. Rebuild turns a proposal into a full SKILL.md, you check the diff, and Apply writes it. Undo puts the previous file back as long as you haven&apos;t edited it since.
        Skills linked into another repo are edited in that repo&apos;s working copy, so commit them there.
      </p>
      <section className="space-y-3">
        <h3 className="text-sm font-medium">Ready to apply <span className="text-muted-foreground">{pending.length}</span></h3>
        {pending.map((p) => <ApplyCard key={p.proposal_id} p={p} onChange={onChange} />)}
        {pending.length === 0 && <p className="rounded-lg border border-dashed p-4 text-sm text-muted-foreground">Nothing accepted yet. Accept a skill update or new skill in the other tabs.</p>}
      </section>
      {applied.length > 0 && (
        <section className="space-y-3">
          <h3 className="text-sm font-medium">Applied <span className="text-muted-foreground">{applied.length}</span></h3>
          {applied.map((p) => <ApplyCard key={p.proposal_id} p={p} onChange={onChange} />)}
        </section>
      )}
    </div>
  )
}

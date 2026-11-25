"use client"

import { useEffect, useState } from "react"
import { Skeleton } from "@/components/ui/skeleton"
import type { ToolDetail } from "@/lib/queries"

function Pre({ label, text, total }: { label: string; text: string; total: number | null }) {
  return (
    <div className="space-y-1">
      <div className="text-[11px] font-medium tracking-wide text-muted-foreground uppercase">{label}</div>
      <pre className="max-h-96 overflow-auto rounded-md border bg-muted/40 p-2.5 font-mono text-xs leading-5 whitespace-pre-wrap break-all">
        {text}
        {total != null && total > text.length && (
          <span className="text-muted-foreground">{`\n… truncated, ${total.toLocaleString("en-IN")} chars total`}</span>
        )}
      </pre>
    </div>
  )
}

// Mounted only while the card is open, so details are fetched on first expand.
export function ToolDetailView({ id }: { id: string }) {
  const [state, setState] = useState<{ data?: ToolDetail; error?: string }>({})

  useEffect(() => {
    let live = true
    fetch(`/api/tool-calls/${id}`)
      .then(async (r) => (r.ok ? r.json() : Promise.reject(new Error((await r.json()).error ?? r.statusText))))
      .then((data) => live && setState({ data }))
      .catch((e: Error) => live && setState({ error: `Could not load this tool call: ${e.message}` }))
    return () => { live = false }
  }, [id])

  if (state.error) return <p className="text-sm text-destructive">{state.error}</p>
  const d = state.data
  if (!d) return <div className="space-y-2"><Skeleton className="h-4 w-24" /><Skeleton className="h-16 w-full" /></div>
  return (
    <>
      {d.skill_base_dir && (
        <p className="text-xs text-muted-foreground">
          Loaded from <code className="font-mono">{d.skill_base_dir}</code>{d.is_user_skill ? " · your skill" : " · plugin or built-in"}
        </p>
      )}
      {d.input_text && <Pre label="Input" text={d.input_text} total={d.input_len} />}
      {d.skill_body && <Pre label="Skill instructions injected" text={d.skill_body} total={d.skill_body_len} />}
      {d.result_text && <Pre label={d.status === "error" ? "Error" : "Output"} text={d.result_text} total={d.result_len} />}
      {!d.result_text && d.status === "pending" && <p className="text-xs text-muted-foreground">No result was recorded for this call.</p>}
    </>
  )
}

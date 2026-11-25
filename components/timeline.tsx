import {
  Bot, Brain, ChevronRight, FileText, Globe, Pencil, Plug, Search, Sparkles, SquareTerminal, TriangleAlert, Wrench,
} from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible"
import { Markdown } from "@/components/markdown"
import { ToolDetailView } from "@/components/tool-detail"
import type { Row } from "@/lib/queries"
import { cn } from "@/lib/utils"

export type SubagentMap = Map<string, { label: string; rows: Row[] }>
type Block = { type: "row"; row: Row } | { type: "steps"; rows: Row[] }

const STEP_KINDS = new Set(["assistant_thinking", "assistant_tool_use"])

function toBlocks(rows: Row[]): Block[] {
  const out: Block[] = []
  for (const row of rows) {
    if (STEP_KINDS.has(row.kind)) {
      if (row.kind === "assistant_thinking" && !row.text) continue
      const last = out.at(-1)
      if (last?.type === "steps") last.rows.push(row)
      else out.push({ type: "steps", rows: [row] })
    } else out.push({ type: "row", row })
  }
  return out
}

function ToolIcon({ name }: { name: string | null }) {
  const c = "size-4 shrink-0 text-muted-foreground"
  if (!name) return <Wrench className={c} />
  if (name.startsWith("mcp__")) return <Plug className={c} />
  if (name === "Bash") return <SquareTerminal className={c} />
  if (name === "Read") return <FileText className={c} />
  if (name === "Edit" || name === "Write" || name === "NotebookEdit") return <Pencil className={c} />
  if (name === "Grep" || name === "Glob" || name === "ToolSearch") return <Search className={c} />
  if (name.startsWith("Web")) return <Globe className={c} />
  if (name === "Agent" || name === "Task") return <Bot className={c} />
  if (name === "Skill") return <Sparkles className={c} />
  return <Wrench className={c} />
}

const shortTool = (name: string) => (name.startsWith("mcp__") ? name.split("__").slice(1).join(" · ") : name)

const fmtMs = (ms: number | null) =>
  ms == null ? null : ms < 1000 ? `${ms} ms` : ms < 60_000 ? `${(ms / 1000).toFixed(1)} s` : `${Math.round(ms / 60_000)} min`

function stepsLabel(rows: Row[]) {
  const counts = new Map<string, number>()
  let thoughts = 0
  for (const r of rows) {
    if (r.kind === "assistant_thinking") thoughts++
    else if (r.tool_name) counts.set(shortTool(r.tool_name), (counts.get(shortTool(r.tool_name)) ?? 0) + 1)
  }
  const tools = [...counts.values()].reduce((a, b) => a + b, 0)
  const top = [...counts].sort((a, b) => b[1] - a[1]).slice(0, 3).map(([n, c]) => (c > 1 ? `${n} ×${c}` : n))
  if (!tools) return "Thought process"
  return `${thoughts ? "Thought, then used" : "Used"} ${tools} tool${tools > 1 ? "s" : ""} · ${top.join(", ")}${counts.size > 3 ? ", …" : ""}`
}

function contains(rows: Row[], focus: string | undefined, subagents: SubagentMap): boolean {
  if (!focus) return false
  return rows.some((r) => r.id === focus || (!!r.tool_call_id && !!subagents.get(r.tool_call_id) && contains(subagents.get(r.tool_call_id)!.rows, focus, subagents)))
}

const focusRing = (on: boolean) => (on ? "rounded-lg ring-2 ring-primary/50 ring-offset-4 ring-offset-background" : undefined)

function Chevron() {
  return <ChevronRight className="size-3.5 shrink-0 transition-transform group-data-[panel-open]:rotate-90" />
}

type Ctx = { subagents: SubagentMap; depth: number; focus?: string }

function ToolCard({ row, subagents, depth, focus }: { row: Row } & Ctx) {
  const sub = row.tool_call_id ? subagents.get(row.tool_call_id) : undefined
  const isSkill = row.tool_name === "Skill"
  const open = row.id === focus || (!!sub && contains(sub.rows, focus, subagents))
  return (
    <Collapsible id={`e-${row.id}`} defaultOpen={open} className={cn("scroll-mt-24 rounded-lg border bg-card", focusRing(row.id === focus))}>
      <CollapsibleTrigger className="group flex w-full min-w-0 items-center gap-2 px-3 py-2 text-left text-sm hover:bg-muted/50">
        <Chevron />
        <ToolIcon name={row.tool_name} />
        <span className="shrink-0 font-medium">{isSkill ? "Skill" : shortTool(row.tool_name ?? "tool")}</span>
        {isSkill && row.skill_name ? (
          <Badge variant={row.is_user_skill ? "default" : "secondary"}>{row.skill_name}</Badge>
        ) : (
          <span className="min-w-0 truncate font-mono text-xs text-muted-foreground">{row.summary}</span>
        )}
        <span className="ml-auto flex shrink-0 items-center gap-2 text-xs text-muted-foreground">
          {sub && <Badge variant="outline">{sub.rows.length} msgs</Badge>}
          {fmtMs(row.duration_ms)}
          {row.status === "error" && <Badge variant="destructive">error</Badge>}
          {row.status === "pending" && <Badge variant="outline">no result</Badge>}
        </span>
      </CollapsibleTrigger>
      <CollapsibleContent className="space-y-3 border-t px-3 py-3">
        {row.tool_call_id && <ToolDetailView id={row.tool_call_id} />}
        {sub && (
          <div className="space-y-2">
            <div className="text-[11px] font-medium tracking-wide text-muted-foreground uppercase">Subagent · {sub.label}</div>
            <div className="border-l-2 pl-4">
              <Timeline rows={sub.rows} subagents={subagents} depth={depth + 1} focus={focus} />
            </div>
          </div>
        )}
      </CollapsibleContent>
    </Collapsible>
  )
}

function Steps({ rows, subagents, depth, focus }: { rows: Row[] } & Ctx) {
  const errors = rows.filter((r) => r.status === "error").length
  return (
    <Collapsible defaultOpen={contains(rows, focus, subagents)}>
      <CollapsibleTrigger className="group flex items-center gap-1.5 rounded-md py-1 text-sm text-muted-foreground hover:text-foreground">
        <Chevron />
        {stepsLabel(rows)}
        {errors > 0 && <span className="text-destructive">· {errors} failed</span>}
      </CollapsibleTrigger>
      <CollapsibleContent className="mt-2 space-y-2 border-l pl-4">
        {rows.map((r) =>
          r.kind === "assistant_thinking" ? (
            <div key={r.id} id={`e-${r.id}`} className={cn("flex scroll-mt-24 gap-2 text-sm text-muted-foreground", focusRing(r.id === focus))}>
              <Brain className="mt-1 size-4 shrink-0" />
              <Markdown className="text-sm leading-6 text-muted-foreground">{r.text ?? ""}</Markdown>
            </div>
          ) : (
            <ToolCard key={r.id} row={r} subagents={subagents} depth={depth} focus={focus} />
          ),
        )}
      </CollapsibleContent>
    </Collapsible>
  )
}

function Folded({ label, text }: { label: string; text: string }) {
  return (
    <Collapsible>
      <CollapsibleTrigger className="group flex items-center gap-1.5 text-xs text-muted-foreground hover:text-foreground">
        <Chevron />
        {label}
      </CollapsibleTrigger>
      <CollapsibleContent>
        <pre className="mt-2 max-h-80 overflow-auto rounded-md border bg-muted/40 p-2.5 font-mono text-xs whitespace-pre-wrap">{text}</pre>
      </CollapsibleContent>
    </Collapsible>
  )
}

function RowView({ row, depth }: { row: Row; depth: number }) {
  const text = row.text ?? ""
  switch (row.kind) {
    case "prompt":
      return (
        <div className="flex justify-end">
          <div className={cn("max-w-[85%] rounded-2xl bg-muted px-4 py-2.5 text-[15px] leading-7 whitespace-pre-wrap break-words", depth > 0 && "max-h-72 overflow-auto text-sm")}>
            {text}
          </div>
        </div>
      )
    case "slash_command": {
      const name = text.match(/<command-name>([^<]*)<\/command-name>/)?.[1] ?? text
      const args = text.match(/<command-args>([\s\S]*?)<\/command-args>/)?.[1]
      return (
        <div className="flex justify-end">
          <div className="max-w-[85%] rounded-2xl bg-muted px-4 py-2.5 text-sm">
            <span className="font-mono font-medium">{name}</span>
            {row.skill_name && <Badge className="ml-2" variant={row.is_user_skill ? "default" : "secondary"}>skill</Badge>}
            {args && <span className="ml-2 whitespace-pre-wrap text-muted-foreground">{args}</span>}
          </div>
        </div>
      )
    }
    case "assistant_text":
      return <Markdown>{text}</Markdown>
    case "assistant_error":
      return (
        <div className="flex items-start gap-2 rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-2 text-sm text-destructive">
          <TriangleAlert className="mt-0.5 size-4 shrink-0" />
          <span className="whitespace-pre-wrap">{text}</span>
        </div>
      )
    case "compact_summary":
      return (
        <div className="space-y-2">
          <div className="flex items-center gap-3 text-xs text-muted-foreground">
            <div className="h-px flex-1 bg-border" />Context compacted<div className="h-px flex-1 bg-border" />
          </div>
          <Folded label="Summary Claude carried forward" text={text} />
        </div>
      )
    case "task_notification":
      return <Folded label="Background task notification" text={text} />
    case "command_output":
      return <Folded label="Command output" text={text.replace(/<\/?local-command-[a-z]+>/g, "").trim()} />
    default:
      return <Folded label={row.kind} text={text} />
  }
}

export function Timeline({ rows, subagents, depth = 0, focus }: { rows: Row[]; subagents: SubagentMap; depth?: number; focus?: string }) {
  return (
    <div className="space-y-5">
      {toBlocks(rows).map((b) =>
        b.type === "steps" ? (
          <Steps key={b.rows[0].id} rows={b.rows} subagents={subagents} depth={depth} focus={focus} />
        ) : (
          <div key={b.row.id} id={`e-${b.row.id}`} className={cn("scroll-mt-24", focusRing(b.row.id === focus))}>
            <RowView row={b.row} depth={depth} />
          </div>
        ),
      )}
    </div>
  )
}

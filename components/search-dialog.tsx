"use client"

import { useRouter } from "next/navigation"
import { useEffect, useState } from "react"
import { ArrowUpRight, Bot, MessageSquare, Search, Sparkles } from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { Command, CommandDialog, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "@/components/ui/command"
import type { SearchGroup, SearchHit } from "@/lib/queries"

const fmt = (d: string | Date | null) =>
  d ? new Date(d).toLocaleDateString("en-IN", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) : ""

const convValue = (g: SearchGroup) => `conv-${g.session_id}`
const hitValue = (g: SearchGroup, h: SearchHit, i: number) => `hit-${g.session_id}-${h.event_id}-${i}`
// cmdk only auto-selects on its own filtering; with server results we select the first row ourselves so Enter works.
const firstValue = (groups: SearchGroup[]) => {
  const g = groups[0]
  if (!g) return ""
  return g.hits[0] ? hitValue(g, g.hits[0], 0) : convValue(g)
}

function Highlight({ text, term }: { text: string; term: string }) {
  const t = term.trim()
  const i = t ? text.toLowerCase().indexOf(t.toLowerCase()) : -1
  if (i < 0) return <>{text}</>
  return (
    <>
      {text.slice(0, i)}
      <mark className="rounded-sm bg-yellow-200/70 px-0.5 text-foreground dark:bg-yellow-500/30">{text.slice(i, i + t.length)}</mark>
      {text.slice(i + t.length)}
    </>
  )
}

function HitRow({ hit, term }: { hit: SearchHit; term: string }) {
  if (hit.kind === "skill") {
    return (
      <>
        <Sparkles className="text-muted-foreground" />
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <span className="font-medium"><Highlight text={hit.label ?? ""} term={term} /></span>
            <Badge variant={hit.is_user_skill ? "default" : "secondary"}>{hit.source === "slash_command" ? "you typed /" : "Claude loaded"}</Badge>
          </div>
          {hit.snippet && <div className="truncate text-xs text-muted-foreground"><Highlight text={hit.snippet} term={term} /></div>}
        </div>
      </>
    )
  }
  return (
    <>
      {hit.kind === "prompt" ? <MessageSquare className="text-muted-foreground" /> : <Bot className="text-muted-foreground" />}
      <div className="min-w-0 flex-1">
        <div className="text-xs text-muted-foreground">{hit.kind === "prompt" ? "You" : "Claude"}</div>
        <div className="line-clamp-2 text-sm"><Highlight text={(hit.snippet ?? "").replace(/\s+/g, " ")} term={term} /></div>
      </div>
    </>
  )
}

export function SearchDialog() {
  const router = useRouter()
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState("")
  const [groups, setGroups] = useState<SearchGroup[]>([])
  const [loading, setLoading] = useState(false)
  const [selected, setSelected] = useState("")

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key.toLowerCase() === "k" && (e.metaKey || e.ctrlKey)) {
        e.preventDefault()
        setOpen((o) => !o)
      }
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [])

  useEffect(() => {
    if (!open) return
    const ctrl = new AbortController()
    const t = setTimeout(async () => {
      setLoading(true)
      try {
        const r = await fetch(`/api/search?q=${encodeURIComponent(query)}`, { signal: ctrl.signal })
        if (r.ok) {
          const data: SearchGroup[] = await r.json()
          setGroups(data)
          setSelected(firstValue(data))
        }
      } catch {
        /* superseded by a newer keystroke */
      } finally {
        if (!ctrl.signal.aborted) setLoading(false)
      }
    }, 150)
    return () => { clearTimeout(t); ctrl.abort() }
  }, [query, open])

  const go = (href: string) => {
    setOpen(false)
    router.push(href)
  }

  // ⌘↵ on any row opens that row's conversation from the top.
  const sessionOf = new Map<string, string>()
  for (const g of groups) {
    sessionOf.set(convValue(g), g.session_id)
    g.hits.forEach((h, i) => sessionOf.set(hitValue(g, h, i), g.session_id))
  }
  const onKeyDown = (e: React.KeyboardEvent) => {
    const session = sessionOf.get(selected)
    if (e.key === "Enter" && (e.metaKey || e.ctrlKey) && session) {
      e.preventDefault()
      e.stopPropagation()
      go(`/s/${session}`)
    }
  }

  return (
    <>
      <button
        onClick={() => setOpen(true)}
        className="flex h-8 w-full min-w-0 items-center gap-2 rounded-md border bg-background px-2.5 text-sm text-muted-foreground hover:bg-muted"
      >
        <Search className="size-3.5 shrink-0" />
        <span className="truncate">Search conversations</span>
        <kbd className="ml-auto rounded border bg-muted px-1.5 font-mono text-[10px]">⌘K</kbd>
      </button>
      <CommandDialog open={open} onOpenChange={setOpen} title="Search" description="Find conversations by skill, prompt, reply or title" className="sm:max-w-2xl">
        <Command shouldFilter={false} value={selected} onValueChange={setSelected} onKeyDownCapture={onKeyDown}>
          <CommandInput placeholder="Skill name, words from a prompt or reply, or a conversation title…" value={query} onValueChange={setQuery} />
          <CommandList className="max-h-[65vh]">
            <CommandEmpty>{loading ? "Searching…" : query ? `No conversation mentions “${query}”.` : "No skill invocations yet."}</CommandEmpty>
            {!query && groups.length > 0 && (
              <div className="px-3 pt-2 text-xs text-muted-foreground">Recent conversations that loaded a skill</div>
            )}
            {groups.map((g) => (
              <CommandGroup
                key={g.session_id}
                heading={
                  <span className="flex min-w-0 items-center gap-2">
                    <span className="truncate text-sm font-medium text-foreground"><Highlight text={g.title} term={query} /></span>
                    <span className="shrink-0 text-muted-foreground">{g.project} · {fmt(g.last_at)}</span>
                  </span>
                }
              >
                <CommandItem value={convValue(g)} onSelect={() => go(`/s/${g.session_id}`)} className="text-muted-foreground">
                  <ArrowUpRight />
                  <span className="flex-1">Open conversation</span>
                  {g.total > 0 && (
                    <span className="text-xs">{g.total} match{g.total > 1 ? "es" : ""}{g.total > g.hits.length ? `, showing ${g.hits.length}` : ""}</span>
                  )}
                </CommandItem>
                {g.hits.map((h, i) => (
                  <CommandItem key={hitValue(g, h, i)} value={hitValue(g, h, i)} onSelect={() => go(`/s/${g.session_id}?focus=${h.event_id}`)}>
                    <HitRow hit={h} term={query} />
                    <span className="shrink-0 self-start text-xs text-muted-foreground">{fmt(h.at)}</span>
                  </CommandItem>
                ))}
              </CommandGroup>
            ))}
          </CommandList>
          {groups.length > 0 && (
            <div className="flex gap-4 border-t px-3 py-2 text-[11px] text-muted-foreground">
              <span><kbd className="font-mono">↵</kbd> jump to that message</span>
              <span><kbd className="font-mono">⌘↵</kbd> open the conversation from the top</span>
            </div>
          )}
        </Command>
      </CommandDialog>
    </>
  )
}

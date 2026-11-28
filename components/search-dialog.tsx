"use client"

import { usePathname, useRouter } from "next/navigation"
import { useEffect, useState } from "react"
import { ArrowUpRight, Bot, MessageSquare, Search, Sparkles } from "lucide-react"
import { useSidebar } from "@/components/ui/sidebar"
import { COMMANDS, matchCommands, type CommandCtx, type PaletteCommand } from "@/components/commands"
import { Badge } from "@/components/ui/badge"
import { Command, CommandDialog, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "@/components/ui/command"
import type { SearchGroup, SearchHit } from "@/lib/queries"

const fmt = (d: string | Date | null) =>
  d ? new Date(d).toLocaleDateString(undefined, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) : ""

const convValue = (g: SearchGroup) => `conv-${g.session_id}`
const hitValue = (g: SearchGroup, h: SearchHit, i: number) => `hit-${g.session_id}-${h.event_id}-${i}`
// cmdk only auto-selects on its own filtering; with server results we select the first row ourselves so Enter works.
const firstValue = (groups: SearchGroup[]) => {
  const g = groups[0]
  if (!g) return ""
  return g.hits[0] ? hitValue(g, g.hits[0], 0) : convValue(g)
}

// Typed into the placeholder one sample at a time, left to right, so an empty palette still shows what it can do.
const SAMPLES = [":dark", "a skill you use", ":sync", "words from a prompt", ":insights", "why the build failed", ":light"]

function useTypedPlaceholder(active: boolean) {
  const [text, setText] = useState("")
  useEffect(() => {
    if (!active) return
    let timer: ReturnType<typeof setTimeout>
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) {
      timer = setTimeout(() => setText(SAMPLES[0]), 0)
      return () => clearTimeout(timer)
    }
    let i = 0
    let c = 0
    let typing = true
    const step = () => {
      const s = SAMPLES[i]
      if (typing) {
        setText(s.slice(0, ++c))
        if (c === s.length) { typing = false; timer = setTimeout(step, 1600); return }
        timer = setTimeout(step, 45 + Math.random() * 45)
      } else {
        setText(s.slice(0, --c))
        if (c === 0) { typing = true; i = (i + 1) % SAMPLES.length; timer = setTimeout(step, 300); return }
        timer = setTimeout(step, 22)
      }
    }
    timer = setTimeout(step, 250)
    return () => clearTimeout(timer)
  }, [active])
  return text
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

// Also the Suspense fallback in the layout, so the sidebar looks the same before the palette hydrates.
export function SearchButton({ onClick }: { onClick?: () => void }) {
  return (
    <button
      onClick={onClick}
      className="flex h-8 w-full min-w-0 items-center gap-2 rounded-md border bg-background px-2.5 text-sm text-muted-foreground hover:bg-muted"
    >
      <Search className="size-3.5 shrink-0" />
      <span className="truncate">Search conversations</span>
      <kbd className="ml-auto rounded border bg-muted px-1.5 font-mono text-[10px]">⌘K</kbd>
    </button>
  )
}

export function SearchDialog() {
  const router = useRouter()
  const pathname = usePathname()
  const { toggleSidebar } = useSidebar()
  const [open, setOpen] = useState(false)
  const [cmdError, setCmdError] = useState<string | null>(null)
  const [query, setQuery] = useState("")
  const [groups, setGroups] = useState<SearchGroup[]>([])
  const [loading, setLoading] = useState(false)
  const [selected, setSelected] = useState("")

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey)) return
      if (e.key.toLowerCase() === "k") {
        e.preventDefault()
        setOpen((o) => !o)
      } else if (e.code === "Semicolon" || e.key === ":") {
        // ⌘: (or ⌘;) opens straight into commands.
        e.preventDefault()
        setOpen(true)
        setQuery(":")
        setSelected(`cmd-${COMMANDS.find((c) => !c.when)!.name}`)
      }
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [])

  const isCmd = query.startsWith(":")
  const typed = useTypedPlaceholder(open && !query)

  useEffect(() => {
    if (!open || isCmd || !query.trim()) return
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
  }, [query, open, isCmd])

  const go = (href: string) => {
    setOpen(false)
    router.push(href)
  }

  const ctx: CommandCtx = { go, pathname, toggleSidebar, fail: (msg) => { setOpen(true); setCmdError(msg) } }
  const commands = isCmd ? matchCommands(query, ctx) : []
  // Spotlight-style: nothing until you type, so opening ⌘K is quiet.
  const shown = isCmd || !query.trim() ? [] : groups
  const runCommand = async (c: PaletteCommand) => {
    setCmdError(null)
    setOpen(false)
    setQuery("")
    await c.run(ctx)
  }
  const onQuery = (q: string) => {
    setQuery(q)
    setCmdError(null)
    if (q.startsWith(":")) setSelected(`cmd-${matchCommands(q, ctx)[0]?.name ?? ""}`)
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
      <SearchButton onClick={() => setOpen(true)} />
      <CommandDialog open={open} onOpenChange={(o) => { setOpen(o); if (!o && query.startsWith(":")) setQuery("") }} title="Search" description="Find conversations by skill, prompt, reply or title" className="sm:max-w-2xl">
        <Command shouldFilter={false} value={selected} onValueChange={setSelected} onKeyDownCapture={onKeyDown}>
          <CommandInput placeholder={`Try ${typed}`} value={query} onValueChange={onQuery} groupClassName="h-12! px-1" className="text-base" />
          <CommandList className="max-h-[70vh] empty:hidden">
            {query.trim() && (
              <CommandEmpty className="px-3 py-4 text-left text-sm text-muted-foreground">
                {isCmd ? `No command starts with “${query.slice(1)}”.` : loading ? "Searching…" : `Nothing mentions “${query}”.`}
              </CommandEmpty>
            )}
            {isCmd && commands.length > 0 && (
              <CommandGroup heading="Commands">
                {commands.map((c) => (
                  <CommandItem key={c.name} value={`cmd-${c.name}`} onSelect={() => runCommand(c)}>
                    <c.icon className="text-muted-foreground" />
                    <code className="font-mono text-sm">:{c.name}</code>
                    <span className="flex-1 truncate text-muted-foreground">{c.hint}</span>
                  </CommandItem>
                ))}
              </CommandGroup>
            )}
            {shown.map((g) => (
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
          {cmdError && <p className="border-t px-3 py-2 text-xs text-destructive">{cmdError}</p>}
          {shown.length > 0 && (
            <div className="flex gap-4 border-t px-3 py-1.5 text-[11px] text-muted-foreground">
              <span><kbd className="font-mono">↵</kbd> go to message</span>
              <span><kbd className="font-mono">⌘↵</kbd> open conversation</span>
            </div>
          )}
        </Command>
      </CommandDialog>
    </>
  )
}

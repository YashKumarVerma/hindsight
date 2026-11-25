"use client"

import Link from "next/link"
import { usePathname } from "next/navigation"
import { useMemo, useState } from "react"
import {
  SidebarGroup, SidebarGroupContent, SidebarGroupLabel, SidebarInput, SidebarMenu, SidebarMenuButton, SidebarMenuItem,
} from "@/components/ui/sidebar"
import type { SessionListItem } from "@/lib/queries"

function bucket(d: Date | null, now: Date) {
  if (!d) return "Undated"
  const days = (new Date(now.toDateString()).getTime() - new Date(d.toDateString()).getTime()) / 86_400_000
  if (days <= 0) return "Today"
  if (days <= 1) return "Yesterday"
  if (days <= 7) return "Previous 7 days"
  if (days <= 30) return "Previous 30 days"
  return d.toLocaleDateString("en-IN", { month: "long", year: "numeric" })
}

export function SessionList({ sessions }: { sessions: SessionListItem[] }) {
  const [query, setQuery] = useState("")
  const pathname = usePathname()

  const groups = useMemo(() => {
    const needle = query.trim().toLowerCase()
    const now = new Date()
    const out = new Map<string, SessionListItem[]>()
    for (const s of sessions) {
      if (needle && !`${s.title} ${s.project}`.toLowerCase().includes(needle)) continue
      const key = bucket(s.ended_at ? new Date(s.ended_at) : null, now)
      out.set(key, [...(out.get(key) ?? []), s])
    }
    return [...out]
  }, [sessions, query])

  return (
    <>
      <div className="px-2 pb-1">
        <SidebarInput placeholder="Search conversations" value={query} onChange={(e) => setQuery(e.target.value)} />
      </div>
      {groups.map(([label, items]) => (
        <SidebarGroup key={label} className="py-1">
          <SidebarGroupLabel>{label}</SidebarGroupLabel>
          <SidebarGroupContent>
            <SidebarMenu>
              {items.map((s) => (
                <SidebarMenuItem key={s.id}>
                  <SidebarMenuButton
                    isActive={pathname === `/s/${s.id}`}
                    className="h-auto flex-col items-start gap-0 py-1.5"
                    render={<Link href={`/s/${s.id}`} />}
                  >
                    <span className="w-full truncate">{s.title}</span>
                    <span className="w-full truncate text-xs text-muted-foreground">{s.project}</span>
                  </SidebarMenuButton>
                </SidebarMenuItem>
              ))}
            </SidebarMenu>
          </SidebarGroupContent>
        </SidebarGroup>
      ))}
      {groups.length === 0 && <p className="px-4 py-2 text-sm text-muted-foreground">No conversations match “{query}”.</p>}
    </>
  )
}

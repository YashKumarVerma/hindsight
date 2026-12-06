"use client"

import Link from "next/link"
import { usePathname } from "next/navigation"
import { Activity, BookOpen, Compass, History, LayoutDashboard, MessagesSquare, Settings, Sparkles, Wrench } from "lucide-react"
import { SidebarGroup, SidebarGroupContent, SidebarGroupLabel, SidebarMenu, SidebarMenuButton, SidebarMenuItem } from "@/components/ui/sidebar"

const VIEWS = [
  { href: "/", label: "Dashboard", icon: LayoutDashboard, active: (p: string) => p === "/" },
  { href: "/conversations", label: "Conversations", icon: MessagesSquare, active: (p: string) => p.startsWith("/s/") || p === "/conversations" },
  { href: "/skills", label: "Skills", icon: BookOpen, active: (p: string) => p.startsWith("/skills") },
  { href: "/insights", label: "Insights", icon: Sparkles, active: (p: string) => p.startsWith("/insights") },
  { href: "/tools", label: "Tools", icon: Wrench, active: (p: string) => p.startsWith("/tools") },
  { href: "/analysis", label: "Analysis runs", icon: Activity, active: (p: string) => p.startsWith("/analysis") },
  { href: "/runs", label: "Sync history", icon: History, active: (p: string) => p.startsWith("/runs") },
  { href: "/settings", label: "Settings", icon: Settings, active: (p: string) => p.startsWith("/settings") },
  { href: "/setup", label: "Setup", icon: Compass, active: (p: string) => p === "/setup" },
]

export function NavViews() {
  return <NavViewsList pathname={usePathname()} />
}

export function NavViewsList({ pathname }: { pathname: string }) {
  return (
    <SidebarGroup>
      <SidebarGroupLabel>Views</SidebarGroupLabel>
      <SidebarGroupContent>
        <SidebarMenu>
          {VIEWS.map((v) => (
            <SidebarMenuItem key={v.href}>
              <SidebarMenuButton isActive={v.active(pathname)} tooltip={v.label} render={<Link href={v.href} />}>
                <v.icon />
                <span>{v.label}</span>
              </SidebarMenuButton>
            </SidebarMenuItem>
          ))}
        </SidebarMenu>
      </SidebarGroupContent>
    </SidebarGroup>
  )
}

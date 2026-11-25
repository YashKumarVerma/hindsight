"use client"

import Link from "next/link"
import { usePathname } from "next/navigation"
import { Activity, History, LayoutDashboard, MessagesSquare, PieChart, Sparkles } from "lucide-react"
import { SidebarGroup, SidebarGroupContent, SidebarGroupLabel, SidebarMenu, SidebarMenuButton, SidebarMenuItem } from "@/components/ui/sidebar"

const VIEWS = [
  { href: "/dashboard", label: "Dashboard", icon: LayoutDashboard, active: (p: string) => p.startsWith("/dashboard") },
  { href: "/conversations", label: "Conversations", icon: MessagesSquare, active: (p: string) => p.startsWith("/s/") || p === "/conversations" },
  { href: "/insights", label: "Insights", icon: Sparkles, active: (p: string) => p.startsWith("/insights") },
  { href: "/analysis", label: "Analysis runs", icon: Activity, active: (p: string) => p.startsWith("/analysis") },
  { href: "/", label: "Overview", icon: PieChart, active: (p: string) => p === "/" },
  { href: "/runs", label: "Sync history", icon: History, active: (p: string) => p.startsWith("/runs") },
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

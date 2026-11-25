import type { Metadata } from "next"
import { Suspense } from "react"
import Link from "next/link"
import { Geist, Geist_Mono } from "next/font/google"
import { MessagesSquare } from "lucide-react"
import { Sidebar, SidebarContent, SidebarFooter, SidebarHeader, SidebarInset, SidebarProvider, SidebarRail, SidebarSeparator } from "@/components/ui/sidebar"
import { Skeleton } from "@/components/ui/skeleton"
import { TooltipProvider } from "@/components/ui/tooltip"
import { SessionList } from "@/components/session-list"
import { NavViews, NavViewsList } from "@/components/nav-views"
import { SearchButton, SearchDialog } from "@/components/search-dialog"
import { SyncStatus } from "@/components/sync-status"
import { ThemeToggle, themeScript } from "@/components/theme-toggle"
import { listSessions } from "@/lib/queries"
import "./globals.css"

const geistSans = Geist({ variable: "--font-sans", subsets: ["latin"] })
const geistMono = Geist_Mono({ variable: "--font-geist-mono", subsets: ["latin"] })

export const metadata: Metadata = {
  title: "Hindsight",
  description: "Your Claude Code conversations, looked back on to make your skills better.",
}

async function Sessions() {
  return <SessionList sessions={await listSessions()} />
}

const SessionsFallback = () => (
  <div className="space-y-3 p-4">{[70, 55, 85, 60, 75, 50, 80, 65].map((w, i) => <Skeleton key={i} className="h-4" style={{ width: `${w}%` }} />)}</div>
)

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className={`${geistSans.variable} ${geistMono.variable} h-full antialiased`} suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: themeScript }} />
      </head>
      <body className="min-h-full font-sans">
        <TooltipProvider>
          <SidebarProvider>
            <Sidebar collapsible="icon">
              <SidebarHeader>
                <div className="flex items-center">
                  <Link href="/" className="flex h-8 min-w-0 flex-1 items-center gap-2 overflow-hidden px-2 font-semibold group-data-[collapsible=icon]:px-1.5">
                    <MessagesSquare className="size-4 shrink-0" />
                    <span className="truncate group-data-[collapsible=icon]:hidden">Hindsight</span>
                  </Link>
                  <span className="group-data-[collapsible=icon]:hidden"><ThemeToggle /></span>
                </div>
                <div className="group-data-[collapsible=icon]:hidden">
                  <Suspense fallback={<SearchButton />}><SearchDialog /></Suspense>
                </div>
              </SidebarHeader>
              <SidebarContent>
                <Suspense fallback={<NavViewsList pathname="" />}><NavViews /></Suspense>
                <SidebarSeparator className="group-data-[collapsible=icon]:hidden" />
                <div className="group-data-[collapsible=icon]:hidden">
                  <div className="px-4 pt-2 pb-1 text-xs font-medium text-sidebar-foreground/70">Conversations</div>
                  <Suspense fallback={<SessionsFallback />}><Sessions /></Suspense>
                </div>
              </SidebarContent>
              <SidebarFooter className="group-data-[collapsible=icon]:hidden">
                <SyncStatus />
              </SidebarFooter>
              <SidebarRail />
            </Sidebar>
            <SidebarInset className="min-w-0">{children}</SidebarInset>
          </SidebarProvider>
        </TooltipProvider>
      </body>
    </html>
  )
}

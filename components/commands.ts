import { Activity, BookOpen, Compass, FilePen, History, LayoutDashboard, MessagesSquare, Moon, PanelLeft, Presentation, RefreshCw, Settings, Sparkles, Sun, SunMoon, Wrench } from "lucide-react"
import { setTheme } from "@/components/theme-toggle"

export type CommandCtx = { go: (href: string) => void; pathname: string; toggleSidebar: () => void; fail: (msg: string) => void }
export type PaletteCommand = {
  name: string
  aliases?: string[]
  hint: string
  icon: typeof Sun
  when?: (ctx: CommandCtx) => boolean
  run: (ctx: CommandCtx) => void | Promise<void>
}

const sessionIn = (pathname: string) => pathname.match(/^\/s\/([0-9a-f-]{36})/)?.[1]

// ":" in ⌘K. Names are matched by prefix, so ":d" finds :dark and :dash.
export const COMMANDS: PaletteCommand[] = [
  { name: "dark", hint: "Dark mode", icon: Moon, run: () => setTheme("dark") },
  { name: "light", hint: "Light mode", icon: Sun, run: () => setTheme("light") },
  { name: "system", aliases: ["auto-theme"], hint: "Follow the Mac's light or dark setting", icon: SunMoon, run: () => setTheme("system") },
  {
    name: "sync",
    hint: "Sync conversations now",
    icon: RefreshCw,
    run: async ({ fail }) => {
      const r = await fetch("/api/ingest", { method: "POST" })
      if (r.ok) window.dispatchEvent(new Event("hindsight:sync-started"))
      else fail((await r.json().catch(() => ({}))).error ?? "Could not start the sync.")
    },
  },
  {
    name: "analyse",
    aliases: ["analyze"],
    hint: "Analyse this conversation (spends plan usage)",
    icon: Sparkles,
    when: ({ pathname }) => !!sessionIn(pathname),
    run: async ({ pathname, go, fail }) => {
      const r = await fetch("/api/analysis", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ action: "session", session_id: sessionIn(pathname) }) })
      const body = await r.json().catch(() => ({}))
      if (body.run_id) go(`/analysis/runs/${body.run_id}`)
      else fail(body.error ?? "Could not start the analysis.")
    },
  },
  { name: "sidebar", hint: "Show or hide the sidebar", icon: PanelLeft, run: ({ toggleSidebar }) => toggleSidebar() },
  { name: "dash", aliases: ["dashboard", "home"], hint: "Go to Dashboard", icon: LayoutDashboard, run: ({ go }) => go("/") },
  { name: "convs", aliases: ["conversations", "list"], hint: "Go to Conversations", icon: MessagesSquare, run: ({ go }) => go("/conversations") },
  { name: "skills", hint: "Go to Skills: every skill you have and how it's used", icon: BookOpen, run: ({ go }) => go("/skills") },
  { name: "insights", hint: "Go to Insights", icon: Sparkles, run: ({ go }) => go("/insights") },
  { name: "apply", hint: "Go to Insights › Apply changes", icon: FilePen, run: ({ go }) => go("/insights?tab=apply") },
  { name: "tools", aliases: ["failures", "bash"], hint: "Go to Tools: usage, failures, what to automate", icon: Wrench, run: ({ go }) => go("/tools") },
  { name: "runs", aliases: ["analysis", "limits"], hint: "Go to Analysis runs and plan usage", icon: Activity, run: ({ go }) => go("/analysis") },
  { name: "history", aliases: ["syncs"], hint: "Go to Sync history", icon: History, run: ({ go }) => go("/runs") },
  { name: "settings", aliases: ["config", "preferences", "limits-settings"], hint: "Usage limits, model, sync schedule", icon: Settings, run: ({ go }) => go("/settings") },
  { name: "setup", aliases: ["welcome", "walkthrough", "doctor"], hint: "Check Claude Code, transcripts and the database; how Hindsight works", icon: Compass, run: ({ go }) => go("/setup") },
  { name: "demo", aliases: ["features", "showcase"], hint: "Live examples of every feature and edge case", icon: Presentation, run: ({ go }) => go("/demo") },
]

export function matchCommands(query: string, ctx: CommandCtx) {
  const term = query.slice(1).trim().toLowerCase()
  return COMMANDS.filter((c) => (!c.when || c.when(ctx)) && [c.name, ...(c.aliases ?? [])].some((n) => n.startsWith(term)))
}

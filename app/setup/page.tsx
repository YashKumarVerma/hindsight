import Link from "next/link"
import { execFile } from "node:child_process"
import { readdir } from "node:fs/promises"
import { homedir } from "node:os"
import path from "node:path"
import { promisify } from "node:util"
import { connection } from "next/server"
import { CircleCheck, CircleX, TriangleAlert } from "lucide-react"
import { SidebarTrigger } from "@/components/ui/sidebar"
import { RecheckButton } from "@/components/recheck-button"
import { claudeBin } from "@/lib/claude-bin"
import { q } from "@/lib/db"
import { configuredUrl } from "@/lib/local-db"

type Check = { label: string; state: "ok" | "warn" | "fail"; detail: React.ReactNode; fix?: React.ReactNode }

const run = promisify(execFile)
const count = (dir: string, keep: (name: string) => boolean, recursive = false) =>
  readdir(dir, { recursive }).then((f) => f.filter(keep).length, () => null)
const Cmd = ({ children }: { children: string }) => <code className="rounded bg-muted px-1 py-0.5 font-mono text-xs">{children}</code>

async function checks(): Promise<Check[]> {
  const out: Check[] = []

  const [major, minor] = process.versions.node.split(".").map(Number)
  out.push(major > 23 || (major === 23 && minor >= 6)
    ? { label: "Node.js", state: "ok", detail: `v${process.versions.node}` }
    : { label: "Node.js", state: "fail", detail: `v${process.versions.node}; the sync and analyser need 23.6 or newer.`, fix: <>Install a newer Node, e.g. <Cmd>nvm install 24</Cmd>, then start Hindsight again.</> })

  const bin = claudeBin()
  if (!bin) {
    out.push({ label: "Claude Code CLI", state: "fail", detail: <>{process.env.CLAUDE_BIN ? <><Cmd>CLAUDE_BIN</Cmd> is set to <Cmd>{process.env.CLAUDE_BIN}</Cmd>, which isn&apos;t a program.</> : "No claude found on PATH, ~/.local/bin, /opt/homebrew/bin or /usr/local/bin."} Browsing works; analysis and backtests don&apos;t.</>,
      fix: <>Install Claude Code (<Cmd>curl -fsSL https://claude.ai/install.sh | bash</Cmd>), or set <Cmd>CLAUDE_BIN</Cmd> to its path and restart Hindsight.</> })
  } else {
    const opts = { cwd: homedir(), timeout: 15_000 }
    const version = await run(bin, ["--version"], opts).then((r) => r.stdout.trim(), () => null)
    out.push(version
      ? { label: "Claude Code CLI", state: "ok", detail: <><Cmd>{bin}</Cmd> · {version}</> }
      : { label: "Claude Code CLI", state: "fail", detail: <><Cmd>{bin}</Cmd> didn&apos;t run.</>, fix: <>Run <Cmd>{`${bin} --version`}</Cmd> in a terminal to see why.</> })
    // Reads the login state locally; no call to Claude, nothing spent.
    const auth = version ? await run(bin, ["auth", "status"], opts).then((r) => JSON.parse(r.stdout) as { loggedIn?: boolean; subscriptionType?: string; authMethod?: string }, () => null) : null
    if (version) out.push(auth?.loggedIn
      ? { label: "Claude login", state: "ok", detail: auth.subscriptionType ? `Logged in, ${auth.subscriptionType} plan. Analysis spends this plan's usage.` : `Logged in (${auth.authMethod ?? "unknown method"}).` }
      : { label: "Claude login", state: auth ? "fail" : "warn", detail: auth ? "Not logged in, so analysis would fail." : "Couldn't read the login state (older Claude Code?).", fix: <>Run <Cmd>claude</Cmd> once in a terminal and log in.</> })
  }

  const src = process.env.SRC ?? path.join(homedir(), ".claude", "projects")
  const transcripts = await count(src, (f) => f.endsWith(".jsonl"), true)
  out.push(transcripts
    ? { label: "Transcripts", state: "ok", detail: <>{transcripts.toLocaleString()} transcript files in <Cmd>{src}</Cmd></> }
    : { label: "Transcripts", state: "fail", detail: transcripts === null ? <><Cmd>{src}</Cmd> doesn&apos;t exist.</> : <>No conversations in <Cmd>{src}</Cmd> yet.</>, fix: "Use Claude Code for a conversation or two, then sync." })

  const skillsDir = path.join(homedir(), ".claude", "skills")
  const skills = await count(skillsDir, (f) => !f.startsWith("."))
  out.push(skills
    ? { label: "Skills", state: "ok", detail: <>{skills} in <Cmd>{skillsDir}</Cmd></> }
    : { label: "Skills", state: "warn", detail: <>No skills in <Cmd>{skillsDir}</Cmd>. Hindsight can still propose new ones from repeated work.</> })

  const db = await q<{ sessions: number; last: Date | null }>(`SELECT (SELECT count(*)::int FROM claude.sessions) AS sessions, (SELECT max(finished_at) FROM claude.ingest_runs) AS last`)
    .then(([r]) => r, (e: Error) => e)
  const where = configuredUrl() ? "Your Postgres" : "Built-in database"
  out.push(db instanceof Error
    ? { label: "Database", state: "fail", detail: `${where}: ${db.message}`, fix: <>See Settings › Database, or <Cmd>~/.hindsight/db.log</Cmd> for the built-in one.</> }
    : db.sessions
      ? { label: "Database", state: "ok", detail: <>{where}, {db.sessions.toLocaleString()} conversations synced{db.last && <>, last sync {new Date(db.last).toLocaleString(undefined, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}</>}.</> }
      : { label: "Database", state: "warn", detail: `${where} is up but empty. The first sync runs on start and takes about a minute.`, fix: <>Wait, or press Sync now in <Link href="/runs" className="underline underline-offset-4">Sync history</Link>.</> })

  return out
}

const ICON = {
  ok: <CircleCheck className="size-4 text-emerald-600 dark:text-emerald-400" />,
  warn: <TriangleAlert className="size-4 text-amber-600 dark:text-amber-400" />,
  fail: <CircleX className="size-4 text-destructive" />,
}

const STEPS: { title: string; href: string; link: string; body: React.ReactNode }[] = [
  { title: "Sync your conversations", href: "/runs", link: "Sync history", body: "Hindsight copies the transcripts Claude Code keeps in ~/.claude/projects into its own database: on start, every 5 minutes while a tab is open, and nightly if you turn it on. Free, and nothing leaves your machine." },
  { title: "Look back", href: "/", link: "Dashboard", body: <>The Dashboard shows when and how you use Claude Code. Conversations lists every session; open one for the full timeline with tool calls and subagents. <kbd className="rounded border px-1 font-mono text-xs">⌘K</kbd> searches everything, and <Cmd>:</Cmd> in it runs commands.</> },
  { title: "Analyse conversations", href: "/conversations", link: "Conversations", body: "Analyse on a conversation, or a batch, sends it to Claude through your own login. Claude notes what you had to do right after a skill ran that the skill should have done, and repeated work that could be a skill. This spends plan usage: about $0.004 per 1,000 transcript characters, shown before every batch. Settings stops a batch before it eats your 5-hour or weekly window." },
  { title: "Review insights", href: "/insights", link: "Insights", body: "Findings across conversations become proposals: an update to a skill, shown as a diff of its SKILL.md with the evidence behind each change, or a new skill. Accept or dismiss each." },
  { title: "Backtest before you apply", href: "/insights", link: "a skill update", body: "On a skill update, Backtest replays past conversations with the current and the proposed SKILL.md (tools are blocked, nothing runs) and Claude judges whether each finding is fixed. Accurate, but it re-reads whole conversations: check the estimate first." },
  { title: "Apply, and undo if needed", href: "/skills", link: "Skills", body: "Apply writes the new SKILL.md into ~/.claude/skills; Undo puts the old one back. Hindsight snapshots the folder before every change, and Skills › Snapshots can restore any of them." },
  { title: "Find what to automate", href: "/tools", link: "Tools", body: "Tools groups your Bash calls into patterns, shows the ones that keep failing, and ranks repeated work worth turning into a script, skill or MCP tool." },
]

export default async function SetupPage() {
  await connection()
  const list = await checks()
  const failed = list.filter((c) => c.state === "fail").length
  return (
    <div className="flex min-h-svh flex-col">
      <header className="flex items-center gap-2 border-b px-4 py-2.5">
        <SidebarTrigger />
        <h1 className="text-sm font-medium">Setup</h1>
      </header>
      <div className="mx-auto w-full max-w-3xl space-y-10 px-4 py-6 sm:px-6">
        <section className="space-y-3">
          <div className="flex flex-wrap items-center gap-2">
            <div className="min-w-0 flex-1">
              <h2 className="text-lg font-semibold">{failed ? `${failed} thing${failed === 1 ? "" : "s"} to fix` : "Ready"}</h2>
              <p className="text-sm text-muted-foreground">What Hindsight needs on this machine. Checking costs nothing.</p>
            </div>
            <RecheckButton />
          </div>
          <ul className="divide-y rounded-xl border bg-card">
            {list.map((c) => (
              <li key={c.label} className="flex gap-3 px-4 py-3">
                <span className="mt-0.5 shrink-0">{ICON[c.state]}</span>
                <div className="min-w-0 space-y-1 text-sm break-words">
                  <div className="font-medium">{c.label}</div>
                  <div className="text-muted-foreground">{c.detail}</div>
                  {c.fix && <div>{c.fix}</div>}
                </div>
              </li>
            ))}
          </ul>
        </section>

        <section className="space-y-3">
          <div>
            <h2 className="text-lg font-semibold">How Hindsight works</h2>
            <p className="text-sm text-muted-foreground">It reads your Claude Code history and helps you improve your skills from it. Everything runs on this machine; only conversations you analyse go to Claude.</p>
          </div>
          <ol className="space-y-4">
            {STEPS.map((s, i) => (
              <li key={s.title} className="flex gap-3">
                <span className="flex size-6 shrink-0 items-center justify-center rounded-full border text-xs tabular-nums">{i + 1}</span>
                <div className="min-w-0 space-y-1">
                  <h3 className="text-sm font-medium">{s.title}</h3>
                  <p className="text-sm text-muted-foreground">{s.body}</p>
                  <Link href={s.href} className="text-sm underline-offset-4 hover:underline">Open {s.link} →</Link>
                </div>
              </li>
            ))}
          </ol>
        </section>
      </div>
    </div>
  )
}

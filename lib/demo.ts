import { q } from "@/lib/db"

// One entry per row in docs/FEATURES.md that has a screen to show. `id` is the anchor (/demo#id) the doc links to.
// `sql` finds live examples in your database (columns: href, label, note); `href` is for fixed pages.
export type DemoItem = { id: string; area: string; kind: "feature" | "edge"; title: string; show: string; href?: string; sql?: string }
export type DemoResult = DemoItem & { examples: { href: string; label: string; note: string | null }[]; error?: string }

const T = `coalesce(nullif(s.custom_title, ''), s.ai_title, nullif(left(s.last_prompt, 80), ''), left(s.session_id::text, 8))`
const S = (where: string, note: string, order = "s.ended_at DESC", limit = 5) => `
  SELECT '/s/' || s.session_id AS href, ${T} AS label, ${note} AS note
  FROM claude.sessions s WHERE ${where} ORDER BY ${order} LIMIT ${limit}`

export const DEMO: DemoItem[] = [
  // Ingest
  { id: "sync-history", area: "Ingest", kind: "feature", title: "Sync history", show: "Every run with its trigger, duration and new events", href: "/runs" },
  { id: "rerun-no-dupes", area: "Ingest", kind: "edge", title: "Re-running a sync adds no duplicates", show: "Successful syncs that found nothing new", href: "/runs",
    sql: `SELECT '/runs' AS href, 'Sync #' || run_id || ' · ' || source::text AS label, to_char(started_at, 'DD Mon HH24:MI') || ' · ' || lines_seen || ' lines read, 0 new' AS note
          FROM claude.ingest_runs WHERE status = 'success' AND events_inserted = 0 ORDER BY run_id DESC LIMIT 3` },
  { id: "auto-sync", area: "Ingest", kind: "feature", title: "Auto sync every 5 minutes while open", show: "Auto-triggered syncs",
    sql: `SELECT '/runs' AS href, 'Sync #' || run_id AS label, to_char(started_at, 'DD Mon HH24:MI') || ' · ' || events_inserted || ' new events' AS note
          FROM claude.ingest_runs WHERE source::text = 'auto' ORDER BY run_id DESC LIMIT 3` },
  { id: "database", area: "Ingest", kind: "feature", title: "Built-in database or your own Postgres", show: "Settings › Database: where the data lives, paste a connection string to switch", href: "/settings" },
  { id: "backups", area: "Ingest", kind: "feature", title: "Backup and restore", show: "Settings › Backups: back up now, download or restore any backup", href: "/settings" },
  { id: "fast-sync", area: "Ingest", kind: "feature", title: "Routine sync reads only changed transcripts", show: "Recent syncs and how many lines each read",
    sql: `SELECT '/runs' AS href, 'Sync #' || run_id || ' · ' || source::text AS label, lines_seen || ' lines read in ' || round(extract(epoch FROM finished_at - started_at)) || ' s' AS note
          FROM claude.ingest_runs WHERE status = 'success' ORDER BY run_id DESC LIMIT 3` },
  { id: "forked", area: "Ingest", kind: "edge", title: "Forked conversations: copied history left out", show: "Conversations forked from another; inherited lines don't count",
    sql: S("s.forked_from_session_id IS NOT NULL", `(SELECT count(*) FROM claude.messages m WHERE m.session_id = s.session_id AND m.is_inherited) || ' inherited messages'`) },

  // Browse
  { id: "dashboard", area: "Browse", kind: "feature", title: "Dashboard", show: "Heatmap, punch card, highlights", href: "/" },
  { id: "conversation-list", area: "Browse", kind: "feature", title: "Conversation list", show: "Filters, sort, Analysed column", href: "/conversations" },
  { id: "subagents", area: "Browse", kind: "feature", title: "Conversation with subagent threads", show: "Timeline with nested subagent threads",
    sql: `SELECT '/s/' || s.session_id AS href, ${T} AS label, count(*) || ' subagents' AS note
          FROM claude.sessions s JOIN claude.transcripts t ON t.session_id = s.session_id AND t.kind = 'subagent'
          GROUP BY s.session_id ORDER BY count(*) DESC LIMIT 3` },
  { id: "pr-links", area: "Browse", kind: "feature", title: "Conversation with PR links", show: "PR chips in the conversation header",
    sql: `SELECT '/s/' || s.session_id AS href, ${T} AS label, count(*) || ' PRs' AS note
          FROM claude.sessions s JOIN claude.pr_links l USING (session_id) GROUP BY s.session_id ORDER BY count(*) DESC LIMIT 3` },
  { id: "jump-to-message", area: "Browse", kind: "feature", title: "Search jumps to the exact message", show: "A skill call highlighted in place (what a ⌘K result opens)",
    sql: `SELECT '/s/' || s.session_id || '?focus=' || c.call_event_id AS href, ${T} AS label, si.skill_name AS note
          FROM claude.skill_invocations si JOIN claude.tool_calls c USING (tool_call_id) JOIN claude.sessions s ON s.session_id = si.session_id
          WHERE NOT si.is_inherited ORDER BY si.skill_invocation_id DESC LIMIT 3` },
  { id: "untitled", area: "Browse", kind: "edge", title: "Untitled conversations fall back to the first prompt", show: "Conversations with no title",
    sql: S("nullif(s.custom_title, '') IS NULL AND s.ai_title IS NULL AND s.last_prompt IS NOT NULL", `'no title'`) },

  // Tools
  { id: "tools", area: "Tools", kind: "feature", title: "Tool usage and what to automate", show: "Candidates for new tools, recurring failures, Bash patterns", href: "/tools" },
  { id: "tool-failures", area: "Tools", kind: "edge", title: "Most common tool failure types", show: "Failed calls by tool, newest first (grouped on the Tools page)",
    sql: `SELECT '/s/' || c.session_id || '?focus=' || c.call_event_id AS href, c.tool_name AS label, left(regexp_replace(coalesce(c.result_text, ''), '\\s+', ' ', 'g'), 90) AS note
          FROM claude.tool_calls c WHERE c.is_error AND NOT c.is_inherited ORDER BY c.called_at DESC NULLS LAST LIMIT 5` },

  { id: "tool-design", area: "Tools", kind: "feature", title: "Designed tool for a repeated pattern", show: "Interface, calls it replaces, failures it handles, draft files",
    sql: `SELECT '/tools/pattern?p=' || replace(pattern, ' ', '%20') AS href, name || ' · ' || kind AS label, 'for ' || pattern || ', from ' || calls_seen || ' calls' AS note
          FROM claude.tool_proposals ORDER BY created_at DESC LIMIT 3` },
  { id: "tool-pattern", area: "Tools", kind: "feature", title: "One pattern, every call", show: "All calls of a pattern with failures, before designing",
    href: "/tools/pattern?p=go%20test" },

  { id: "setup", area: "Analysis", kind: "feature", title: "Setup and walkthrough", show: "Checks with fixes, then how Hindsight works", href: "/setup" },
  { id: "settings", area: "Analysis", kind: "feature", title: "Settings", show: "Usage limits, model, sync schedule", href: "/settings" },

  // Analysis
  { id: "analysis-box", area: "Analysis", kind: "feature", title: "Analysis on a conversation", show: "Summary and findings box at the top",
    sql: `SELECT '/s/' || s.session_id AS href, ${T} AS label, count(f.*) || ' findings' AS note
          FROM claude.sessions s JOIN claude.skill_findings f USING (session_id) GROUP BY s.session_id ORDER BY count(f.*) DESC LIMIT 3` },
  { id: "batch-run", area: "Analysis", kind: "feature", title: "Batch run page", show: "Progress, totals, call table",
    sql: `SELECT '/analysis/runs/' || run_id AS href, 'Run #' || run_id AS label, sessions_done || ' done, ' || sessions_failed || ' failed · $' || round(cost_usd, 2) AS note
          FROM claude.analysis_runs WHERE kind = 'session' AND sessions_done > 1 ORDER BY run_id DESC LIMIT 2` },
  { id: "synthesis-run", area: "Analysis", kind: "feature", title: "Synthesis run page", show: "Synthesis call, diff rebuilds, proposals",
    sql: `SELECT '/analysis/runs/' || run_id AS href, 'Run #' || run_id AS label, status::text || ' · $' || round(cost_usd, 2) AS note
          FROM claude.analysis_runs WHERE kind = 'synthesis' ORDER BY run_id DESC LIMIT 2` },
  { id: "single-run", area: "Analysis", kind: "feature", title: "Single-conversation run page", show: "Step-by-step: prepared, reviewing, saved",
    sql: `SELECT '/analysis/runs/' || r.run_id AS href, 'Run #' || r.run_id AS label, r.status::text AS note
          FROM claude.analysis_runs r WHERE r.kind = 'session' AND (SELECT count(*) FROM claude.analysis_calls c WHERE c.run_id = r.run_id) = 1
          ORDER BY r.run_id DESC LIMIT 2` },
  { id: "costs", area: "Analysis", kind: "feature", title: "Cost log and plan usage", show: "Spend, priciest calls, limits forecast", href: "/analysis" },
  { id: "blocked", area: "Analysis", kind: "edge", title: "Claude's safeguards refused: marked Blocked", show: "Amber banner on the conversation; skipped by batch runs",
    sql: S("s.analysis_blocked IS NOT NULL", "s.analysis_blocked", "s.analyzed_at DESC", 20) },
  { id: "failed-in-batch", area: "Analysis", kind: "edge", title: "A conversation fails, the batch carries on", show: "Run with failed rows (filter Failed)",
    sql: `SELECT '/analysis/runs/' || run_id AS href, 'Run #' || run_id AS label, sessions_failed || ' failed of ' || (sessions_done + sessions_failed) AS note
          FROM claude.analysis_runs WHERE sessions_failed > 0 ORDER BY run_id DESC LIMIT 3` },
  { id: "pending-new-messages", area: "Analysis", kind: "edge", title: "New messages after analysis: back to pending", show: "Analysed conversations that have moved on since",
    sql: S("s.is_analyzed AND s.analysis_blocked IS NULL AND s.ended_at > s.analyzed_at", `'analysed ' || to_char(s.analyzed_at, 'DD Mon HH24:MI')`) },
  { id: "evidence-dropped", area: "Analysis", kind: "edge", title: "Findings whose cited message didn't exist", show: "Quote shown without a jump link",
    sql: `SELECT '/s/' || s.session_id AS href, ${T} AS label, f.skill_name || ': ' || left(f.title, 60) AS note
          FROM claude.skill_findings f JOIN claude.sessions s USING (session_id) WHERE f.evidence_event_id IS NULL ORDER BY f.finding_id DESC LIMIT 3` },

  // Insights
  { id: "insights", area: "Insights", kind: "feature", title: "Insights", show: "Updates, new skills, findings, Apply tabs", href: "/insights" },
  { id: "proposal-update", area: "Insights", kind: "feature", title: "Skill update with a git-style diff", show: "Proposal page: diff and evidence sidebar",
    sql: `SELECT '/insights/proposals/' || proposal_id AS href, name AS label, title AS note FROM claude.skill_proposals
          WHERE kind = 'skill_update' AND rebuilt_skill_md IS NOT NULL ORDER BY length(rebuilt_skill_md) DESC LIMIT 3` },
  { id: "proposal-new", area: "Insights", kind: "feature", title: "New skill proposal", show: "Whole file as additions",
    sql: `SELECT '/insights/proposals/' || proposal_id AS href, name AS label, title AS note FROM claude.skill_proposals
          WHERE kind = 'new_skill' ORDER BY proposal_id DESC LIMIT 3` },
  { id: "apply", area: "Insights", kind: "feature", title: "Apply changes", show: "Accepted proposals ready to write", href: "/insights?tab=apply" },
  { id: "skills-dashboard", area: "Insights", kind: "feature", title: "Skills dashboard", show: "Every skill with uses, sparkline, findings and versions; filter Never used", href: "/skills" },
  { id: "skill-snapshots", area: "Insights", kind: "feature", title: "Skill snapshots", show: "Skills › Snapshots: list, take a snapshot, apply any one", href: "/skills/snapshots" },
  { id: "backtest", area: "Insights", kind: "feature", title: "Backtest a skill update", show: "Backtest page: conversations, estimate, verdicts",
    sql: `SELECT '/insights/proposals/' || b.proposal_id || '/backtest' AS href, p.name AS label, count(c.*) FILTER (WHERE c.verdict = 'fixed') || ' fixed of ' || count(c.*) AS note
          FROM claude.backtests b JOIN claude.skill_proposals p USING (proposal_id) LEFT JOIN claude.backtest_cases c USING (backtest_id)
          GROUP BY b.backtest_id, b.proposal_id, p.name ORDER BY b.backtest_id DESC LIMIT 3` },
  { id: "applied", area: "Insights", kind: "edge", title: "Applied proposal with Undo", show: "Proposal page in the applied state",
    sql: `SELECT '/insights/proposals/' || proposal_id AS href, name AS label, to_char(applied_at, 'DD Mon HH24:MI') AS note FROM claude.skill_proposals
          WHERE status = 'applied' ORDER BY applied_at DESC LIMIT 3` },
]

export async function getDemo(): Promise<DemoResult[]> {
  return Promise.all(DEMO.map(async (d) => ({
    ...d,
    ...(d.sql ? await q<DemoResult["examples"][number]>(d.sql).then((examples) => ({ examples }), (e: Error) => ({ examples: [], error: e.message })) : { examples: [] }),
  })))
}

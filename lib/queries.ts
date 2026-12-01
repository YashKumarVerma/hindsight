import { cacheLife } from "next/cache"
import { q, qCached } from "./db"
import { readSkill, type SkillOnDisk } from "./skills"

export type SessionDetail = {
  id: string; title: string; cwd: string | null; git_branch: string | null; started_at: Date | null; ended_at: Date | null
  cost_usd: number | null; human_messages: number; tool_calls: number; subagents: number; output_tokens: number | null
  models: string[] | null; prs: { url: string; number: number; repo: string }[] | null
  forked_from: string | null; forked_from_title: string | null; entrypoint: string | null; cli_version: string | null
  analysis_blocked: string | null
}

export async function getSession(id: string) {
  const [s] = await q<SessionDetail>(`
    SELECT s.session_id AS id,
           coalesce(nullif(s.custom_title, ''), s.ai_title, nullif(left(s.last_prompt, 80), ''), 'Untitled session') AS title,
           s.cwd, s.git_branch, s.started_at, s.ended_at, s.cost_usd::float AS cost_usd, s.entrypoint, s.cli_version,
           v.human_messages::int, v.tool_calls::int, v.subagents::int, v.output_tokens::float AS output_tokens,
           (SELECT array_agg(DISTINCT model) FROM claude.messages m WHERE m.session_id = s.session_id AND m.model IS NOT NULL AND m.model <> '<synthetic>') AS models,
           (SELECT json_agg(json_build_object('url', pr_url, 'number', pr_number, 'repo', pr_repository) ORDER BY first_seen_at) FROM claude.pr_links l WHERE l.session_id = s.session_id) AS prs,
           s.forked_from_session_id AS forked_from,
           (SELECT coalesce(f.custom_title, f.ai_title) FROM claude.sessions f WHERE f.session_id = s.forked_from_session_id) AS forked_from_title,
           s.analysis_blocked
    FROM claude.sessions s JOIN claude.v_session_summary v USING (session_id)
    WHERE s.session_id = $1`, [id])
  return s
}

export type Row = {
  id: string; transcript_id: number; kind: string; text: string | null; occurred_at: Date | null; model: string | null
  tool_call_id: string | null; tool_name: string | null; status: "pending" | "success" | "error" | null
  summary: string | null; duration_ms: number | null; skill_name: string | null; is_user_skill: boolean | null
}

export type Transcript = {
  transcript_id: number; kind: "main" | "subagent"; agent_id: string | null; agent_type: string | null
  agent_description: string | null; spawned_by_tool_call_id: string | null
}

export const getTimeline = (id: string) =>
  q<Row>(`
    SELECT m.event_id::text AS id, m.transcript_id, m.kind::text, m.text, m.occurred_at, m.model,
           c.tool_call_id::text, c.tool_name, c.status::text,
           left(coalesce(c.input ->> 'command', c.input ->> 'file_path', c.input ->> 'pattern', c.input ->> 'url',
                         c.input ->> 'query', c.input ->> 'description', c.input ->> 'skill', c.input ->> 'prompt', ''), 240) AS summary,
           round(extract(epoch FROM c.returned_at - c.called_at) * 1000)::int AS duration_ms,
           si.skill_name, si.is_user_skill
    FROM claude.messages m
    JOIN claude.events e USING (event_id)
    LEFT JOIN claude.tool_calls c ON c.call_event_id = m.event_id
    LEFT JOIN claude.skill_invocations si ON si.tool_call_id = c.tool_call_id OR si.slash_command_event_id = m.event_id
    WHERE m.session_id = $1 AND NOT m.is_inherited AND m.kind NOT IN ('tool_result', 'skill_body', 'meta')
    ORDER BY m.transcript_id, e.line_no`, [id])

export type ToolDetail = {
  input_text: string | null; input_len: number | null; result_text: string | null; result_len: number | null
  status: string; skill_base_dir: string | null; is_user_skill: boolean | null; skill_body: string | null; skill_body_len: number | null
}

// ponytail: capped at 50k chars per field so one giant Write or Bash dump can't freeze the tab.
export async function getToolDetail(id: string) {
  const [d] = await q<ToolDetail>(`
    SELECT left(jsonb_pretty(c.input), 50000) AS input_text, length(jsonb_pretty(c.input)) AS input_len,
           left(c.result_text, 50000) AS result_text, length(c.result_text) AS result_len, c.status::text,
           si.skill_base_dir, si.is_user_skill, left(b.text, 50000) AS skill_body, length(b.text) AS skill_body_len
    FROM claude.tool_calls c
    LEFT JOIN claude.skill_invocations si ON si.tool_call_id = c.tool_call_id
    LEFT JOIN claude.messages b ON b.event_id = si.skill_body_event_id
    WHERE c.tool_call_id = $1`, [id])
  return d
}

export const getTranscripts = (id: string) =>
  q<Transcript>(`
    SELECT transcript_id, kind::text, agent_id, agent_type, agent_description, spawned_by_tool_call_id::text
    FROM claude.transcripts WHERE session_id = $1 ORDER BY transcript_id`, [id])

export type Overview = {
  sessions: number; prompts: number; tool_calls: number; skills: number; output_tokens: number
  cost_usd: number; last_ingest: Date | null; first_at: Date | null
}

export const getOverview = async () => {
  const [o] = await q<Overview>(`
    SELECT (SELECT count(*)::int FROM claude.sessions) AS sessions,
           (SELECT count(*)::int FROM claude.messages WHERE kind IN ('prompt', 'slash_command') AND NOT is_inherited) AS prompts,
           (SELECT count(*)::int FROM claude.tool_calls WHERE NOT is_inherited) AS tool_calls,
           (SELECT count(*)::int FROM claude.skill_invocations WHERE NOT is_inherited) AS skills,
           (SELECT sum(output_tokens)::float FROM claude.api_responses) AS output_tokens,
           (SELECT coalesce(sum(cost_usd), 0)::float FROM claude.sessions) AS cost_usd,
           (SELECT max(finished_at) FROM claude.ingest_runs) AS last_ingest,
           (SELECT min(started_at) FROM claude.sessions) AS first_at`)
  const tools = await q<{ tool_name: string; calls: number; errors: number }>(
    `SELECT tool_name, calls::int, errors::int FROM claude.v_tool_usage ORDER BY calls DESC LIMIT 10`)
  const skills = await q<{ skill_name: string; n: number; is_user_skill: boolean | null }>(
    `SELECT skill_name, count(*)::int AS n, bool_or(is_user_skill) AS is_user_skill
     FROM claude.skill_invocations WHERE NOT is_inherited GROUP BY 1 ORDER BY 2 DESC LIMIT 10`)
  return { ...o, tools, topSkills: skills }
}

export type IngestRun = {
  run_id: number; source: "manual" | "cron" | "ui"; status: "running" | "success" | "failed" | "interrupted"
  started_at: Date; finished_at: Date | null; seconds: number | null; files_seen: number | null; lines_seen: number | null
  lines_invalid: number | null; events_inserted: number | null; events_updated: number | null; error: string | null
}

export const listRuns = (limit = 50) =>
  q<IngestRun>(`
    SELECT run_id::int, source::text,
           CASE WHEN status = 'running' AND started_at < now() - interval '1 hour' THEN 'interrupted' ELSE status::text END AS status,
           started_at, finished_at, extract(epoch FROM coalesce(finished_at, now()) - started_at)::float AS seconds,
           files_seen, lines_seen, lines_invalid, events_inserted, events_updated, error
    FROM claude.ingest_runs ORDER BY run_id DESC LIMIT $1`, [limit])

export type SearchHit = {
  kind: "skill" | "prompt" | "reply"; event_id: string | null; label: string | null; snippet: string | null
  at: Date | null; is_user_skill: boolean | null; source: string | null
}
export type SearchGroup = {
  session_id: string; title: string; project: string; last_at: Date | null; total: number; title_match: boolean; hits: SearchHit[]
}

const TITLE = `coalesce(nullif(s.custom_title, ''), s.ai_title, nullif(left(s.last_prompt, 80), ''), 'Untitled session')`

// ponytail: ILIKE scans ~4k messages per keystroke, fine at this size; add pg_trgm if it gets slow.
export async function search(raw: string): Promise<SearchGroup[]> {
  const term = raw.trim()
  const like = `%${term.replace(/[\\%_]/g, (c) => "\\" + c)}%`
  const rows = await q<SearchHit & { session_id: string; title: string; project: string; last_at: Date | null; total: number; title_match: boolean }>(`
    WITH hits AS (
      SELECT si.session_id, coalesce(c.call_event_id, si.slash_command_event_id)::text AS event_id, 'skill' AS kind,
             si.skill_name AS label, si.args AS snippet, si.invoked_at AS at, si.is_user_skill, si.source::text AS source
      FROM claude.skill_invocations si LEFT JOIN claude.tool_calls c USING (tool_call_id)
      WHERE NOT si.is_inherited AND ($1 = '' OR si.skill_name ILIKE $2 OR si.args ILIKE $2)
      UNION ALL
      SELECT m.session_id, m.event_id::text, CASE WHEN m.role = 'user' THEN 'prompt' ELSE 'reply' END, NULL,
             substring(m.text FROM greatest(1, strpos(lower(m.text), lower($1)) - 60) FOR 220), m.occurred_at, NULL, NULL
      FROM claude.messages m
      WHERE $1 <> '' AND m.kind IN ('prompt', 'slash_command', 'assistant_text') AND NOT m.is_inherited AND m.text ILIKE $2
      UNION ALL
      SELECT s.session_id, NULL, NULL, NULL, NULL, s.ended_at, NULL, NULL
      FROM claude.sessions s JOIN claude.projects p USING (project_id)
      WHERE $1 <> '' AND (${TITLE} ILIKE $2 OR p.dir_name ILIKE $2)
    ),
    ranked AS (
      SELECT h.*,
             count(h.event_id) OVER w AS total,
             bool_or(h.event_id IS NULL) OVER w AS title_match,
             max(h.at) OVER w AS last_at,
             row_number() OVER (PARTITION BY h.session_id ORDER BY (h.event_id IS NULL), array_position(ARRAY['skill','prompt','reply'], h.kind), h.at DESC) AS rn
      FROM hits h WINDOW w AS (PARTITION BY h.session_id)
    ),
    top_sessions AS (
      SELECT session_id FROM ranked GROUP BY session_id ORDER BY max(last_at) DESC NULLS LAST LIMIT $3
    )
    SELECT r.session_id, ${TITLE} AS title, regexp_replace(coalesce(p.cwd, p.dir_name), '^.*/', '') AS project,
           r.last_at, r.total::int, r.title_match, r.kind, r.event_id, r.label, r.snippet, r.at, r.is_user_skill, r.source
    FROM ranked r
    JOIN top_sessions USING (session_id)
    JOIN claude.sessions s USING (session_id)
    JOIN claude.projects p USING (project_id)
    WHERE r.rn <= 5
    ORDER BY r.last_at DESC NULLS LAST, r.session_id, r.rn`, [term, like, term ? 20 : 10])

  const groups = new Map<string, SearchGroup>()
  for (const r of rows) {
    const g = groups.get(r.session_id) ?? { session_id: r.session_id, title: r.title, project: r.project, last_at: r.last_at, total: r.total, title_match: r.title_match, hits: [] }
    if (r.event_id) g.hits.push({ kind: r.kind, event_id: r.event_id, label: r.label, snippet: r.snippet, at: r.at, is_user_skill: r.is_user_skill, source: r.source })
    groups.set(r.session_id, g)
  }
  return [...groups.values()]
}

export type DashboardRow = {
  id: string; title: string; project: string; git_branch: string | null; started_at: Date | null; ended_at: Date | null
  prompts: number; replies: number; tool_calls: number; tool_errors: number; subagents: number; output_tokens: number | null
  cost_usd: number | null; models: string[] | null; skills: string[] | null; prs: number; forked: boolean
  is_analyzed: boolean; analyzed_at: Date | null; analysis_blocked: string | null
}

export const listDashboard = () =>
  q<DashboardRow>(`
    SELECT s.session_id AS id, ${TITLE} AS title,
           regexp_replace(coalesce(p.cwd, p.dir_name), '^.*/', '') AS project, nullif(s.git_branch, 'HEAD') AS git_branch,
           s.started_at, s.ended_at,
           coalesce(m.prompts, 0)::int AS prompts, coalesce(m.replies, 0)::int AS replies,
           coalesce(c.calls, 0)::int AS tool_calls, coalesce(c.errors, 0)::int AS tool_errors,
           (SELECT count(*)::int FROM claude.transcripts t WHERE t.session_id = s.session_id AND t.kind = 'subagent') AS subagents,
           (SELECT sum(r.output_tokens)::float FROM claude.api_responses r WHERE r.first_seen_session_id = s.session_id) AS output_tokens,
           s.cost_usd::float AS cost_usd, m.models,
           (SELECT array_agg(DISTINCT si.skill_name ORDER BY si.skill_name) FROM claude.skill_invocations si WHERE si.session_id = s.session_id AND NOT si.is_inherited) AS skills,
           (SELECT count(*)::int FROM claude.pr_links l WHERE l.session_id = s.session_id) AS prs,
           s.forked_from_session_id IS NOT NULL AS forked,
           s.is_analyzed, s.analyzed_at, s.analysis_blocked
    FROM claude.sessions s
    JOIN claude.projects p USING (project_id)
    LEFT JOIN (
      SELECT session_id,
             count(*) FILTER (WHERE kind IN ('prompt', 'slash_command')) AS prompts,
             count(*) FILTER (WHERE kind = 'assistant_text') AS replies,
             array_agg(DISTINCT model) FILTER (WHERE model IS NOT NULL AND model <> '<synthetic>') AS models
      FROM claude.messages WHERE NOT is_inherited GROUP BY session_id
    ) m USING (session_id)
    LEFT JOIN (
      SELECT session_id, count(*) AS calls, count(*) FILTER (WHERE status = 'error') AS errors
      FROM claude.tool_calls WHERE NOT is_inherited GROUP BY session_id
    ) c USING (session_id)
    ORDER BY s.ended_at DESC NULLS LAST`)

export type Proposal = {
  proposal_id: string; kind: "new_skill" | "skill_update"; name: string; title: string; description: string | null
  rationale: string | null; draft: string | null; occurrence_count: number; confidence: string; status: string
  created_at: Date; evidence: { session_id: string; note: string; title: string | null }[]; finding_ids: string[]
  rebuilt_skill_md: string | null; rebuilt_base_sha: string | null; rebuilt_base_md: string | null; rebuilt_summary: string | null; rebuilt_at: Date | null
  previous_skill_md: string | null; applied_path: string | null; applied_at: Date | null
  disk?: SkillOnDisk | null
}
export type Finding = {
  finding_id: string; session_id: string; session_title: string; skill_name: string; kind: string; title: string
  detail: string | null; suggested_change: string | null; evidence_event_id: string | null; evidence_quote: string | null
  confidence: string; status: string; created_at: Date
}
export type AnalysisRun = {
  run_id: number; kind: string; status: string; model: string; started_at: Date; finished_at: Date | null
  sessions_done: number; sessions_failed: number; sessions_total?: number | null; subject?: string | null; stop_at?: Date | null; stop_reason?: string | null; cost_usd: number; error: string | null
}

const proposalSql = (where: string) => `
    SELECT p.proposal_id::text, p.kind::text, p.name, p.title, p.description, p.rationale, p.draft, p.occurrence_count,
           p.confidence::text, p.status::text, p.created_at, p.finding_ids::text[] AS finding_ids,
           p.rebuilt_skill_md, p.rebuilt_base_sha, p.rebuilt_base_md, p.rebuilt_summary, p.rebuilt_at, p.previous_skill_md, p.applied_path, p.applied_at,
           coalesce((SELECT json_agg(json_build_object('session_id', e ->> 'session_id', 'note', e ->> 'note',
                       'title', (SELECT coalesce(nullif(s.custom_title, ''), s.ai_title) FROM claude.sessions s WHERE s.session_id::text = e ->> 'session_id')))
                     FROM jsonb_array_elements(p.evidence) e), '[]') AS evidence
    FROM claude.skill_proposals p
    WHERE ${where}
    ORDER BY p.status = 'open' DESC, p.kind, array_length(p.finding_ids, 1) DESC NULLS LAST, p.occurrence_count DESC, p.proposal_id`

export async function getInsights() {
  const proposals = await q<Proposal>(proposalSql("p.status <> 'superseded'"))
  const findings = await q<Finding>(`
    SELECT f.finding_id::text, f.session_id, coalesce(nullif(s.custom_title, ''), s.ai_title, 'Untitled') AS session_title,
           f.skill_name, f.kind::text, f.title, f.detail, f.suggested_change, f.evidence_event_id::text, f.evidence_quote,
           f.confidence::text, f.status::text, f.created_at
    FROM claude.skill_findings f JOIN claude.sessions s USING (session_id)
    ORDER BY f.skill_name, array_position(ARRAY['high','medium','low'], f.confidence::text), f.created_at DESC`)
  const runs = await q<AnalysisRun>(`
    SELECT run_id::int, kind::text,
           CASE WHEN status = 'running' AND started_at < now() - interval '2 hours' THEN 'failed' ELSE status::text END AS status,
           model, started_at, finished_at, sessions_done, sessions_failed, cost_usd::float, error
    FROM claude.analysis_runs ORDER BY run_id DESC LIMIT 10`)
  const [stats] = await q<{ analyzed: number; pending: number; total_cost: number }>(`
    SELECT (SELECT count(*)::int FROM claude.sessions WHERE is_analyzed) AS analyzed,
           (SELECT count(*)::int FROM claude.sessions s WHERE s.ended_at < now() - interval '30 minutes'
              AND EXISTS (SELECT 1 FROM claude.messages m WHERE m.session_id = s.session_id AND m.kind = 'prompt' AND NOT m.is_inherited)
              AND s.analysis_blocked IS NULL AND (NOT s.is_analyzed OR s.ended_at > s.analyzed_at)) AS pending,
           (SELECT coalesce(sum(cost_usd), 0)::float FROM claude.analysis_runs) AS total_cost`)
  for (const p of proposals) p.disk = readSkill(p.name)
  return { proposals, findings, runs, stats }
}

export type ProposalDetail = { proposal: Proposal; findings: Finding[]; siblings: { proposal_id: string; name: string; status: string }[] }

export async function getProposal(id: string): Promise<ProposalDetail | null> {
  const [proposal] = await q<Proposal>(proposalSql("p.proposal_id = $1"), [id])
  if (!proposal) return null
  proposal.disk = readSkill(proposal.name)
  const findings = await q<Finding>(`
    SELECT f.finding_id::text, f.session_id, coalesce(nullif(s.custom_title, ''), s.ai_title, 'Untitled') AS session_title,
           f.skill_name, f.kind::text, f.title, f.detail, f.suggested_change, f.evidence_event_id::text, f.evidence_quote,
           f.confidence::text, f.status::text, f.created_at
    FROM claude.skill_findings f JOIN claude.sessions s USING (session_id)
    WHERE f.finding_id = ANY($1::bigint[]) ORDER BY array_position(ARRAY['high','medium','low'], f.confidence::text)`, [proposal.finding_ids])
  // Same order as the Insights tab it came from (same kind and status), for Previous / Next.
  const siblings = await q<{ proposal_id: string; name: string; status: string }>(
    `SELECT proposal_id, name, status FROM (${proposalSql("p.status = $1::claude.review_status AND p.kind = $2::claude.proposal_kind")}) x`, [proposal.status, proposal.kind])
  return { proposal, findings, siblings }
}

export type SessionInsight = { summary: string | null; analyzed_at: Date; findings: Finding[] }

export async function getSessionInsight(id: string): Promise<SessionInsight | null> {
  const [a] = await q<{ summary: string | null; analyzed_at: Date }>(`SELECT summary, analyzed_at FROM claude.session_analyses WHERE session_id = $1`, [id])
  if (!a) return null
  const findings = await q<Finding>(`
    SELECT f.finding_id::text, f.session_id, '' AS session_title, f.skill_name, f.kind::text, f.title, f.detail, f.suggested_change,
           f.evidence_event_id::text, f.evidence_quote, f.confidence::text, f.status::text, f.created_at
    FROM claude.skill_findings f WHERE f.session_id = $1 ORDER BY array_position(ARRAY['high','medium','low'], f.confidence::text)`, [id])
  return { ...a, findings }
}

export type AnalysisCall = {
  call_id: string; run_id: number; session_id: string | null; title: string | null; kind: string; status: string
  started_at: Date; prompt_chars: number | null; input_total: number | null; cache_read: number | null; output_tokens: number | null
  thinking_tokens: number | null; cost_usd: number | null; duration_ms: number | null; findings: number | null; workflows: number | null
  proposals: number | null; error: string | null; subject?: string | null
}
export type AnalysisRunRow = {
  run_id: number; kind: string; status: string; model: string; started_at: Date; finished_at: Date | null; seconds: number | null; subject: string | null
  ok: number; failed: number; input_total: number | null; output_tokens: number | null; cost_usd: number; error: string | null
}

const INPUT_TOTAL = `(c.input_tokens + c.cache_creation_input_tokens + c.cache_read_input_tokens)`

export async function getAnalysisDashboard() {
  const [totals] = await q<{
    runs: number; calls: number; failed: number; input_total: number; cache_read: number; output_tokens: number; thinking_tokens: number
    cost_usd: number; avg_session_cost: number | null; avg_session_seconds: number | null; untracked: number; analyzed: number; pending: number
  }>(`
    SELECT (SELECT count(*)::int FROM claude.analysis_runs) AS runs,
           count(*)::int AS calls,
           count(*) FILTER (WHERE c.status = 'failed')::int AS failed,
           coalesce(sum(${INPUT_TOTAL}), 0)::float AS input_total,
           coalesce(sum(c.cache_read_input_tokens), 0)::float AS cache_read,
           coalesce(sum(c.output_tokens), 0)::float AS output_tokens,
           coalesce(sum(c.thinking_tokens), 0)::float AS thinking_tokens,
           coalesce(sum(c.cost_usd), 0)::float AS cost_usd,
           avg(c.cost_usd) FILTER (WHERE c.kind = 'session' AND c.status = 'success')::float AS avg_session_cost,
           avg(c.duration_ms / 1000.0) FILTER (WHERE c.kind = 'session' AND c.status = 'success')::float AS avg_session_seconds,
           count(*) FILTER (WHERE c.input_tokens IS NULL AND c.status = 'success')::int AS untracked,
           (SELECT count(*)::int FROM claude.sessions WHERE is_analyzed) AS analyzed,
           (SELECT count(*)::int FROM claude.sessions s WHERE s.ended_at < now() - interval '30 minutes'
              AND EXISTS (SELECT 1 FROM claude.messages m WHERE m.session_id = s.session_id AND m.kind = 'prompt' AND NOT m.is_inherited)
              AND s.analysis_blocked IS NULL AND (NOT s.is_analyzed OR s.ended_at > s.analyzed_at)) AS pending
    FROM claude.analysis_calls c`)
  const daily = await q<{ day: string; calls: number; cost_usd: number; tokens: number }>(`
    SELECT to_char(date_trunc('day', c.started_at AT TIME ZONE $1), 'YYYY-MM-DD') AS day, count(*)::int AS calls,
           coalesce(sum(c.cost_usd), 0)::float AS cost_usd, coalesce(sum(${INPUT_TOTAL} + c.output_tokens), 0)::float AS tokens
    FROM claude.analysis_calls c WHERE c.started_at > now() - interval '30 days'
    GROUP BY 1 ORDER BY 1`, [tz()])
  const runs = await q<AnalysisRunRow>(`
    SELECT r.run_id::int, r.kind::text,
           CASE WHEN r.status = 'running' AND r.started_at < now() - interval '2 hours' THEN 'failed' ELSE r.status::text END AS status,
           r.model, r.started_at, r.finished_at, extract(epoch FROM coalesce(r.finished_at, now()) - r.started_at)::float AS seconds,
           count(c.call_id) FILTER (WHERE c.status = 'success')::int AS ok,
           count(c.call_id) FILTER (WHERE c.status = 'failed')::int AS failed,
           sum(${INPUT_TOTAL})::float AS input_total, sum(c.output_tokens)::float AS output_tokens,
           r.cost_usd::float, r.error, r.subject
    FROM claude.analysis_runs r LEFT JOIN claude.analysis_calls c USING (run_id)
    GROUP BY r.run_id ORDER BY r.run_id DESC LIMIT 100`)
  const callSelect = `
    SELECT c.call_id::text, c.run_id::int, c.session_id, coalesce(nullif(s.custom_title, ''), s.ai_title) AS title, c.kind::text, c.status::text,
           c.started_at, c.prompt_chars, ${INPUT_TOTAL}::float AS input_total, c.cache_read_input_tokens::float AS cache_read,
           c.output_tokens::float, c.thinking_tokens::float, c.cost_usd::float, c.duration_ms, c.findings, c.workflows, c.proposals, c.error,
           (SELECT r.subject FROM claude.analysis_runs r WHERE r.run_id = c.run_id) AS subject
    FROM claude.analysis_calls c LEFT JOIN claude.sessions s USING (session_id)`
  const calls = await q<AnalysisCall>(`${callSelect} WHERE c.run_id IN (SELECT run_id FROM claude.analysis_runs ORDER BY run_id DESC LIMIT 100) ORDER BY c.call_id`)
  const priciest = await q<AnalysisCall>(`${callSelect} WHERE c.cost_usd IS NOT NULL ORDER BY c.cost_usd DESC LIMIT 5`)
  // Same line budget analyze.ts uses, so this tracks its --dry-run within a few percent.
  const [estimate] = await q<{ chars: number | null; rate: number | null }>(`
    WITH pending AS (
      SELECT s.session_id FROM claude.sessions s
      WHERE s.ended_at < now() - interval '30 minutes'
        AND EXISTS (SELECT 1 FROM claude.messages m WHERE m.session_id = s.session_id AND m.kind = 'prompt' AND NOT m.is_inherited)
        AND s.analysis_blocked IS NULL AND (NOT s.is_analyzed OR s.ended_at > s.analyzed_at)),
    lines AS (
      SELECT p.session_id, sum(CASE m.kind
          WHEN 'prompt' THEN least(length(coalesce(m.text, '')), 3000) + 30
          WHEN 'assistant_text' THEN least(length(coalesce(m.text, '')), 1500) + 30
          WHEN 'assistant_tool_use' THEN CASE
            WHEN c.status = 'error' THEN 60 + least(length(coalesce(c.input ->> 'command', c.input ->> 'file_path', c.input ->> 'pattern', c.input ->> 'url', c.input ->> 'description', c.input ->> 'prompt', '')), 150)
                                       + least(length(coalesce(c.result_text, '')), 300)
            WHEN c.tool_name = 'Skill' THEN 120
            ELSE 8 END
          WHEN 'command_output' THEN least(length(coalesce(m.text, '')), 400) + 30
          ELSE 60 END) AS chars
      FROM pending p JOIN claude.messages m USING (session_id)
      JOIN claude.transcripts t ON t.transcript_id = m.transcript_id AND t.kind = 'main'
      LEFT JOIN claude.tool_calls c ON c.call_event_id = m.event_id
      WHERE NOT m.is_inherited AND m.kind IN ('prompt', 'slash_command', 'command_output', 'assistant_text', 'assistant_tool_use', 'compact_summary', 'assistant_error')
      GROUP BY 1),
    skills AS (
      SELECT si.session_id, sum(least(length(coalesce(b.text, '')), 15000) + 100) AS chars
      FROM (SELECT DISTINCT ON (session_id, skill_name) * FROM claude.skill_invocations WHERE NOT is_inherited ORDER BY session_id, skill_name, invoked_at) si
      LEFT JOIN claude.messages b ON b.event_id = si.skill_body_event_id GROUP BY 1)
    SELECT sum(least(250000, l.chars) + coalesce(s.chars, 0) + 300)::float AS chars,
           (SELECT sum(cost_usd) / nullif(sum(prompt_chars), 0) FROM claude.analysis_calls WHERE kind = 'session' AND status = 'success')::float AS rate
    FROM lines l LEFT JOIN skills s USING (session_id)`)
  return { totals, daily, runs, calls, priciest, estimate }
}

export type RunDetail = {
  run: AnalysisRun
  calls: (AnalysisCall & { finished_at: Date | null; project: string | null; streamed_chars: number | null; thinking_chars: number | null; progress_at: Date | null })[]
  findings: Finding[]
  proposals: { proposal_id: string; kind: string; name: string; title: string }[]
  session: {
    session_id: string; title: string; project: string; prompts: number; tool_calls: number
    skills: string[] | null; summary: string | null; workflows: { name: string; description: string; steps: string[]; covered_by_skill: string | null }[] | null
    analysed_by_this_run: boolean
  } | null
  expected_ms_per_char: number | null
  // Typical ms per prompt character by call kind, for the "usually about" bars.
  expected: Record<string, number>
  reset: { resets_at: Date; utilization: number } | null
  now: Date
}

export async function getRunDetail(id: string): Promise<RunDetail | null> {
  const [run] = await q<AnalysisRun>(`
    SELECT run_id::int, kind::text,
           CASE WHEN status = 'running' AND started_at < now() - interval '2 hours' THEN 'failed' ELSE status::text END AS status,
           model, started_at, finished_at, sessions_done, sessions_failed, sessions_total, subject, stop_at, stop_reason, cost_usd::float, error
    FROM claude.analysis_runs WHERE run_id = $1`, [id])
  if (!run) return null
  const calls = await q<RunDetail["calls"][number]>(`
    SELECT c.call_id::text, c.run_id::int, c.session_id, coalesce(nullif(s.custom_title, ''), s.ai_title) AS title, c.kind::text, c.status::text,
           c.started_at, c.finished_at, c.prompt_chars, (c.input_tokens + c.cache_creation_input_tokens + c.cache_read_input_tokens)::float AS input_total,
           c.cache_read_input_tokens::float AS cache_read, c.output_tokens::float, c.thinking_tokens::float, c.cost_usd::float, c.duration_ms,
           c.findings, c.workflows, c.proposals, c.error, c.streamed_chars, c.thinking_chars, c.progress_at,
           regexp_replace(coalesce(p.cwd, p.dir_name), '^.*/', '') AS project
    FROM claude.analysis_calls c LEFT JOIN claude.sessions s USING (session_id) LEFT JOIN claude.projects p USING (project_id)
    WHERE c.run_id = $1 ORDER BY c.call_id`, [id])
  const findings = await q<Finding>(`
    SELECT f.finding_id::text, f.session_id, coalesce(nullif(s.custom_title, ''), s.ai_title, 'Untitled') AS session_title, f.skill_name, f.kind::text,
           f.title, f.detail, f.suggested_change, f.evidence_event_id::text, f.evidence_quote, f.confidence::text, f.status::text, f.created_at
    FROM claude.skill_findings f JOIN claude.sessions s USING (session_id) WHERE f.run_id = $1
    ORDER BY array_position(ARRAY['high','medium','low'], f.confidence::text), f.finding_id`, [id])
  const proposals = await q<RunDetail["proposals"][number]>(`SELECT proposal_id::text, kind::text, name, title FROM claude.skill_proposals WHERE run_id = $1 ORDER BY kind, name`, [id])
  // A single-conversation run: the conversation is known from its one call.
  const sessionIds = [...new Set(calls.map((c) => c.session_id).filter(Boolean))] as string[]
  let session: RunDetail["session"] = null
  if (run.kind === "session" && sessionIds.length === 1) {
    const [s] = await q<NonNullable<RunDetail["session"]>>(`
      SELECT s.session_id, coalesce(nullif(s.custom_title, ''), s.ai_title, 'Untitled') AS title,
             regexp_replace(coalesce(p.cwd, p.dir_name), '^.*/', '') AS project,
             (SELECT count(*)::int FROM claude.messages m WHERE m.session_id = s.session_id AND m.kind IN ('prompt', 'slash_command') AND NOT m.is_inherited) AS prompts,
             (SELECT count(*)::int FROM claude.tool_calls c WHERE c.session_id = s.session_id AND NOT c.is_inherited) AS tool_calls,
             (SELECT array_agg(DISTINCT skill_name ORDER BY skill_name) FROM claude.skill_invocations si WHERE si.session_id = s.session_id AND NOT si.is_inherited) AS skills,
             a.summary, a.workflows, coalesce(a.run_id = $2, false) AS analysed_by_this_run
      FROM claude.sessions s JOIN claude.projects p USING (project_id)
      LEFT JOIN claude.session_analyses a USING (session_id)
      WHERE s.session_id = $1`, [sessionIds[0], id])
    session = s ?? null
  }
  const speeds = await q<{ kind: string; ms_per_char: number | null; now: Date }>(`
    SELECT kind::text, (sum(duration_ms)::float / nullif(sum(prompt_chars), 0)) AS ms_per_char, now() AS now
    FROM claude.analysis_calls WHERE status = 'success' AND duration_ms IS NOT NULL AND prompt_chars > 0 GROUP BY kind`)
  const expected = Object.fromEntries(speeds.filter((r) => r.ms_per_char).map((r) => [r.kind, r.ms_per_char!]))
  const [{ now }] = await q<{ now: Date }>(`SELECT now() AS now`)
  const reset = run.status === "running" ? await getFiveHourReset() : null
  return { run, calls, findings, proposals, session, expected_ms_per_char: expected.session ?? null, expected, reset, now }
}

// The current 5-hour window from the newest usage reading, if it hasn't reset yet: the deadline for "stop before the limit resets".
export async function getFiveHourReset(): Promise<{ resets_at: Date; utilization: number } | null> {
  const [r] = await q<{ resets_at: Date; utilization: number }>(`
    SELECT five_hour_resets_at AS resets_at, five_hour_utilization::float AS utilization FROM claude.rate_limit_snapshots
    WHERE five_hour_resets_at > now() ORDER BY captured_at DESC LIMIT 1`)
  return r ?? null
}

export type LimitWindow = {
  name: "five_hour" | "seven_day"; label: string; utilization: number; resets_at: Date; status: string | null
  checked_at: Date; source: string; reset_since_check: boolean
  pace_per_hour: number | null; pace_basis: "recent" | "average" | null; runs_out_at: Date | null
}
export type RateLimits = { windows: LimitWindow[]; overage_status: string | null; checked_at: Date | null; snapshots: number }

const WINDOWS = [
  { name: "five_hour", label: "5-hour window", hours: 5, recentHours: 2 },
  { name: "seven_day", label: "7-day window", hours: 168, recentHours: 24 },
] as const

// Forecast: recent pace from an earlier reading in the same window when there is one, else the average pace
// since the window opened (a window opens `hours` before it resets).
export async function getRateLimits(): Promise<RateLimits> {
  const rows = await q<{
    captured_at: Date; source: string; status: string | null; overage_status: string | null
    five_hour_utilization: number | null; five_hour_resets_at: Date | null; five_hour_status: string | null
    seven_day_utilization: number | null; seven_day_resets_at: Date | null; seven_day_status: string | null
  }>(`SELECT captured_at, source::text, status, overage_status, five_hour_utilization::float, five_hour_resets_at, five_hour_status,
             seven_day_utilization::float, seven_day_resets_at, seven_day_status
      FROM claude.rate_limit_snapshots WHERE captured_at > now() - interval '8 days' ORDER BY captured_at DESC`)
  const latest = rows[0]
  if (!latest) return { windows: [], overage_status: null, checked_at: null, snapshots: 0 }
  const now = Date.now()
  const windows: LimitWindow[] = []
  for (const w of WINDOWS) {
    const u = latest[`${w.name}_utilization`]
    const resets = latest[`${w.name}_resets_at`]
    if (u == null || !resets) continue
    const tL = new Date(latest.captured_at).getTime()
    const resetMs = new Date(resets).getTime()
    const startMs = resetMs - w.hours * 3_600_000
    const sameWindow = rows.filter((r) => r[`${w.name}_resets_at`] && new Date(r[`${w.name}_resets_at`]!).getTime() === resetMs)
    const earlier = sameWindow
      .filter((r) => tL - new Date(r.captured_at).getTime() >= 10 * 60_000 && tL - new Date(r.captured_at).getTime() <= w.recentHours * 3_600_000)
      .at(-1)
    let pace: number | null = null
    let basis: LimitWindow["pace_basis"] = null
    if (earlier && (earlier[`${w.name}_utilization`] ?? 0) <= u) {
      pace = (u - (earlier[`${w.name}_utilization`] ?? 0)) / ((tL - new Date(earlier.captured_at).getTime()) / 3_600_000)
      basis = "recent"
    } else if (tL > startMs) {
      pace = u / ((tL - startMs) / 3_600_000)
      basis = "average"
    }
    const runsOut = pace && pace > 0 ? tL + ((1 - u) / pace) * 3_600_000 : null
    windows.push({
      name: w.name, label: w.label, utilization: u, resets_at: resets, status: latest[`${w.name}_status`],
      checked_at: latest.captured_at, source: latest.source, reset_since_check: now > resetMs,
      pace_per_hour: pace, pace_basis: basis, runs_out_at: runsOut && runsOut < resetMs ? new Date(runsOut) : null,
    })
  }
  return { windows, overage_status: latest.overage_status, checked_at: latest.captured_at, snapshots: rows.length }
}

// ---------------------------------------------------------------- activity (Overview)
export type DayRow = { day: string; prompts: number; tool_calls: number; replies: number; output_tokens: number; sessions: number; cost: number; lines: number }
export type Activity = {
  tz: string
  daily: DayRow[]
  punch: { dow: number; hour: number; prompts: number }[]
  tokens: { input: number; output: number; cache_read: number; cache_write: number; thinking: number }
  words: { yours: number; claude: number }
  lines: { added: number; removed: number }
  models: { model: string; responses: number; output_tokens: number }[]
  projects: { project: string; prompts: number; sessions: number }[]
  biggest: { session_id: string; title: string; prompts: number; tool_calls: number } | null
  busiest_tools: { session_id: string; title: string; tool_calls: number } | null
}

// Set at startup from your conversations (lib/background.ts), so day buckets follow your clock.
const tz = () => Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC"
const typed = "kind = 'prompt' AND NOT is_inherited AND NOT is_sidechain"

export async function getActivity(): Promise<Activity> {
  // Whole-history aggregates: several full scans of messages. Recomputing them on every visit made the
  // Dashboard take over a second, and they don't need to be fresher than a minute.
  "use cache"
  cacheLife("minutes")
  // Independent queries: run together so the page waits for the slowest, not the sum.
  const [daily, punch, [tokens], [words], [lines], models, projects, [biggest], [busiest_tools]] = await Promise.all([
    qCached<DayRow>(`
      WITH m AS (
        SELECT (occurred_at AT TIME ZONE $1)::date AS day,
               count(*) FILTER (WHERE ${typed})::int AS prompts,
               count(*) FILTER (WHERE kind = 'assistant_tool_use')::int AS tool_calls,
               count(*) FILTER (WHERE kind = 'assistant_text')::int AS replies
        FROM claude.messages WHERE NOT is_inherited AND occurred_at IS NOT NULL GROUP BY 1),
      t AS (SELECT (created_at AT TIME ZONE $1)::date AS day, sum(output_tokens)::float AS output_tokens FROM claude.api_responses GROUP BY 1),
      s AS (SELECT (started_at AT TIME ZONE $1)::date AS day, count(*)::int AS sessions, sum(cost_usd)::float AS cost,
                   sum(coalesce(lines_added, 0) + coalesce(lines_removed, 0))::int AS lines
            FROM claude.sessions GROUP BY 1)
      SELECT to_char(g, 'YYYY-MM-DD') AS day, coalesce(m.prompts, 0) AS prompts, coalesce(m.tool_calls, 0) AS tool_calls,
             coalesce(m.replies, 0) AS replies, coalesce(t.output_tokens, 0) AS output_tokens, coalesce(s.sessions, 0) AS sessions,
             coalesce(s.cost, 0) AS cost, coalesce(s.lines, 0) AS lines
      FROM generate_series((SELECT min(day) FROM m WHERE prompts > 0), (now() AT TIME ZONE $1)::date, interval '1 day') g
      LEFT JOIN m ON m.day = g::date LEFT JOIN t ON t.day = g::date LEFT JOIN s ON s.day = g::date
      ORDER BY g`, [tz()]),
    qCached<{ dow: number; hour: number; prompts: number }>(`
      SELECT extract(isodow FROM occurred_at AT TIME ZONE $1)::int AS dow, extract(hour FROM occurred_at AT TIME ZONE $1)::int AS hour, count(*)::int AS prompts
      FROM claude.messages WHERE ${typed} GROUP BY 1, 2`, [tz()]),
    qCached<Activity["tokens"]>(`
      SELECT coalesce(sum(input_tokens), 0)::float AS input, coalesce(sum(output_tokens), 0)::float AS output,
             coalesce(sum(cache_read_input_tokens), 0)::float AS cache_read, coalesce(sum(cache_creation_input_tokens), 0)::float AS cache_write,
             coalesce(sum(thinking_tokens), 0)::float AS thinking
      FROM claude.api_responses`),
    qCached<Activity["words"]>(`
      SELECT coalesce(sum(array_length(regexp_split_to_array(btrim(text), '\\s+'), 1)) FILTER (WHERE ${typed}), 0)::int AS yours,
             coalesce(sum(array_length(regexp_split_to_array(btrim(text), '\\s+'), 1)) FILTER (WHERE kind = 'assistant_text' AND NOT is_inherited), 0)::int AS claude
      FROM claude.messages WHERE (${typed}) OR (kind = 'assistant_text' AND NOT is_inherited)`),
    qCached<Activity["lines"]>(`SELECT coalesce(sum(lines_added), 0)::int AS added, coalesce(sum(lines_removed), 0)::int AS removed FROM claude.sessions`),
    qCached<Activity["models"][number]>(`
      SELECT model, count(*)::int AS responses, coalesce(sum(output_tokens), 0)::float AS output_tokens
      FROM claude.api_responses WHERE model IS NOT NULL AND model <> '<synthetic>' GROUP BY 1 ORDER BY 3 DESC`),
    qCached<Activity["projects"][number]>(`
      SELECT p.dir_name AS project, count(*) FILTER (WHERE m.kind = 'prompt' AND NOT m.is_inherited AND NOT m.is_sidechain)::int AS prompts, count(DISTINCT s.session_id)::int AS sessions
      FROM claude.sessions s JOIN claude.projects p USING (project_id) LEFT JOIN claude.messages m ON m.session_id = s.session_id
      GROUP BY 1 ORDER BY 2 DESC LIMIT 8`),
    qCached<NonNullable<Activity["biggest"]>>(`
      SELECT session_id, coalesce(title, (SELECT CASE WHEN length(btrim(m.text)) > 70 THEN left(btrim(m.text), 69) || '…' ELSE btrim(m.text) END FROM claude.messages m WHERE m.session_id = v.session_id AND m.kind = 'prompt' AND NOT m.is_inherited ORDER BY m.occurred_at LIMIT 1), 'Untitled') AS title, human_messages::int AS prompts, tool_calls::int FROM claude.v_session_summary v ORDER BY human_messages DESC NULLS LAST LIMIT 1`),
    qCached<NonNullable<Activity["busiest_tools"]>>(`
      SELECT session_id, coalesce(title, (SELECT CASE WHEN length(btrim(m.text)) > 70 THEN left(btrim(m.text), 69) || '…' ELSE btrim(m.text) END FROM claude.messages m WHERE m.session_id = v.session_id AND m.kind = 'prompt' AND NOT m.is_inherited ORDER BY m.occurred_at LIMIT 1), 'Untitled') AS title, tool_calls::int FROM claude.v_session_summary v ORDER BY tool_calls DESC NULLS LAST LIMIT 1`),
  ])
  return { tz: tz(), daily, punch, tokens, words, lines, models, projects, biggest: biggest ?? null, busiest_tools: busiest_tools ?? null }
}

export type BacktestStep = { text?: string; tool?: string; input?: unknown }
export type BacktestReplay = { steps: BacktestStep[]; cost: number; error?: string }
export type BacktestCase = {
  finding_id: string; title: string; session_id: string; session_title: string; cut_event_id: string | null; cut_kind: "skill_load" | "prompt" | "tool_result"
  prompt: string | null; original: BacktestStep[]; control: BacktestReplay[]; candidate: BacktestReplay[]
  verdict: "fixed" | "not_fixed" | "unclear" | null; regression: boolean | null; reason: string | null; error: string | null; cost_usd: number | null
}
export type Backtest = {
  backtest_id: number; status: "running" | "done" | "failed" | "stopped"; runs: number; cases_total: number | null; cases_done: number
  skipped: { finding_id: number; why: string }[]; estimate_usd: number | null; cost_usd: number; error: string | null
  started_at: Date; finished_at: Date | null; cases: BacktestCase[]
}

export type BacktestSummary = { status: string; cases: number; fixed: number }
export async function getBacktestSummary(proposalId: string): Promise<BacktestSummary | null> {
  const [b] = await q<BacktestSummary>(`
    SELECT b.status, count(c.*)::int AS cases, count(c.*) FILTER (WHERE c.verdict = 'fixed')::int AS fixed
    FROM claude.backtests b LEFT JOIN claude.backtest_cases c USING (backtest_id)
    WHERE b.backtest_id = (SELECT max(backtest_id) FROM claude.backtests WHERE proposal_id = $1) GROUP BY b.backtest_id, b.status`, [proposalId])
  return b ?? null
}

// The latest backtest of a proposal, with its cases.
export async function getBacktest(proposalId: string): Promise<Backtest | null> {
  const [b] = await q<Omit<Backtest, "cases">>(`
    SELECT backtest_id::int, status, runs, cases_total, cases_done, skipped, estimate_usd::float, cost_usd::float, error, started_at, finished_at
    FROM claude.backtests WHERE proposal_id = $1 ORDER BY backtest_id DESC LIMIT 1`, [proposalId])
  if (!b) return null
  const cases = await q<BacktestCase>(`
    SELECT c.finding_id::text, f.title, c.session_id::text, coalesce(nullif(s.custom_title, ''), s.ai_title, 'Untitled') AS session_title,
           c.cut_event_id::text, c.cut_kind, c.prompt, c.original, c.control, c.candidate, c.verdict, c.regression, c.reason, c.error, c.cost_usd::float
    FROM claude.backtest_cases c JOIN claude.skill_findings f USING (finding_id) LEFT JOIN claude.sessions s ON s.session_id = c.session_id
    WHERE c.backtest_id = $1 ORDER BY array_position(ARRAY['fixed', 'not_fixed', 'unclear'], c.verdict), c.finding_id`, [b.backtest_id])
  return { ...b, cases }
}

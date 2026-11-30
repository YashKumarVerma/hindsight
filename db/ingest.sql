-- Turns claude.stage_lines / stage_files into the archive tables. Run by scripts/ingest.ts, which fills :run_id and :'full'.
-- Every write is an upsert on a natural key, so rerunning never duplicates.
-- Derived tables are rebuilt only for sessions whose lines changed; FULL=1 rebuilds every session from claude.events.

-- ponytail: jsonb rejects \u0000, so it becomes U+FFFD. An escaped "\\u0000" in source text gets mangled the same way; accepted.
DROP TABLE IF EXISTS src, files, agent_meta, changed, touched CASCADE;
CREATE TEMP TABLE src AS
SELECT path, line_no, replace(line, '\u0000', '�')::jsonb AS j
FROM claude.stage_lines
WHERE path LIKE '%.jsonl' AND line <> '' AND pg_input_is_valid(replace(line, '\u0000', '�'), 'jsonb');

-- New enum labels must commit before the main transaction can use them.
SELECT sum(n) AS enum_labels_added FROM (
  SELECT claude.sync_enum('claude.event_type',         ARRAY(SELECT DISTINCT j ->> 'type' FROM src)) n
  UNION ALL SELECT claude.sync_enum('claude.content_block_type', ARRAY(SELECT DISTINCT b ->> 'type' FROM src, jsonb_array_elements(claude.message_blocks(j)) b WHERE j ->> 'type' IN ('user','assistant')))
  UNION ALL SELECT claude.sync_enum('claude.permission_mode',    ARRAY(SELECT DISTINCT j ->> 'permissionMode' FROM src))
  UNION ALL SELECT claude.sync_enum('claude.stop_reason',        ARRAY(SELECT DISTINCT j -> 'message' ->> 'stop_reason' FROM src WHERE j ->> 'type' = 'assistant'))
  UNION ALL SELECT claude.sync_enum('claude.entrypoint',         ARRAY(SELECT DISTINCT j ->> 'entrypoint' FROM src))
  UNION ALL SELECT claude.sync_enum('claude.effort_level',       ARRAY(SELECT DISTINCT j ->> 'effort' FROM src))
  UNION ALL SELECT claude.sync_enum('claude.prompt_source',      ARRAY(SELECT DISTINCT j ->> 'promptSource' FROM src))
  UNION ALL SELECT claude.sync_enum('claude.origin_kind',        ARRAY(SELECT DISTINCT j -> 'origin' ->> 'kind' FROM src))
) x;

BEGIN;

UPDATE claude.ingest_runs r SET
  files_seen = (SELECT count(*) FROM claude.stage_files),
  lines_seen = l.n,
  lines_invalid = l.n - (SELECT count(*) FROM src)
FROM (SELECT count(*) n FROM claude.stage_lines WHERE path LIKE '%.jsonl' AND line <> '') l
WHERE r.run_id = :run_id;

-- ---------------------------------------------------------------- files, projects, sessions, transcripts
CREATE TEMP TABLE files AS
SELECT f.path,
       split_part(f.path, '/', 1)                                           AS dir_name,
       (regexp_match(f.path, '^[^/]+/([0-9a-f-]{36})'))[1]::uuid           AS session_id,
       (regexp_match(f.path, '/subagents/agent-([^/]+)\.jsonl$'))[1]        AS agent_id,
       f.created_at, f.modified_at, f.size_bytes, lc.n                       AS line_count
FROM claude.stage_files f
LEFT JOIN (SELECT path, max(line_no) n FROM claude.stage_lines GROUP BY path) lc USING (path)
WHERE f.path ~ '^[^/]+/[0-9a-f-]{36}(\.jsonl|/subagents/agent-[^/]+\.jsonl)$';

CREATE TEMP TABLE agent_meta AS
SELECT m[1]::uuid AS session_id, m[2] AS agent_id, CASE WHEN pg_input_is_valid(txt, 'jsonb') THEN txt::jsonb END AS meta
FROM (SELECT regexp_match(path, '^[^/]+/([0-9a-f-]{36})/subagents/agent-([^/]+)\.meta\.json$') m,
             string_agg(line, '' ORDER BY line_no) txt
      FROM claude.stage_lines WHERE path LIKE '%.meta.json' GROUP BY path) x
WHERE m IS NOT NULL;

INSERT INTO claude.projects (dir_name)
SELECT DISTINCT dir_name FROM files
ON CONFLICT (dir_name) DO NOTHING;

INSERT INTO claude.sessions (session_id, project_id)
SELECT DISTINCT ON (f.session_id) f.session_id, p.project_id
FROM files f JOIN claude.projects p USING (dir_name)
ORDER BY f.session_id
ON CONFLICT (session_id) DO UPDATE SET last_ingested_at = now();

INSERT INTO claude.transcripts (session_id, kind, agent_id, agent_type, agent_description, file_path,
                                file_created_at, file_modified_at, file_size_bytes, line_count)
SELECT f.session_id,
       CASE WHEN f.agent_id IS NULL THEN 'main' ELSE 'subagent' END::claude.transcript_kind,
       f.agent_id, am.meta ->> 'agentType', am.meta ->> 'description', f.path,
       f.created_at, f.modified_at, f.size_bytes, f.line_count
FROM files f
LEFT JOIN agent_meta am ON am.session_id = f.session_id AND am.agent_id = f.agent_id
ON CONFLICT (file_path) DO UPDATE SET
  agent_type        = coalesce(EXCLUDED.agent_type, transcripts.agent_type),
  agent_description = coalesce(EXCLUDED.agent_description, transcripts.agent_description),
  file_created_at   = least(EXCLUDED.file_created_at, transcripts.file_created_at),
  file_modified_at  = EXCLUDED.file_modified_at,
  file_size_bytes   = EXCLUDED.file_size_bytes,
  line_count        = coalesce(EXCLUDED.line_count, transcripts.line_count), -- unchanged files aren't read
  last_ingested_at  = now();

-- ---------------------------------------------------------------- events
CREATE TEMP TABLE changed (event_id bigint, transcript_id int, inserted boolean);

WITH up AS (
  INSERT INTO claude.events (transcript_id, line_no, uuid, parent_uuid, type, subtype, occurred_at, is_sidechain, raw)
  SELECT t.transcript_id, s.line_no,
         claude.try_uuid(s.j ->> 'uuid'), claude.try_uuid(s.j ->> 'parentUuid'),
         coalesce(s.j ->> 'type', 'unknown')::claude.event_type,
         coalesce(s.j -> 'attachment' ->> 'type', s.j ->> 'subtype', s.j ->> 'operation'),
         claude.try_ts(s.j ->> 'timestamp'),
         (s.j ->> 'isSidechain')::boolean,
         s.j
  FROM src s JOIN claude.transcripts t ON t.file_path = s.path
  ON CONFLICT (transcript_id, line_no) DO UPDATE SET
    uuid = EXCLUDED.uuid, parent_uuid = EXCLUDED.parent_uuid, type = EXCLUDED.type, subtype = EXCLUDED.subtype,
    occurred_at = EXCLUDED.occurred_at, is_sidechain = EXCLUDED.is_sidechain, raw = EXCLUDED.raw
  WHERE events.raw IS DISTINCT FROM EXCLUDED.raw
  RETURNING event_id, transcript_id, (xmax = 0) AS inserted
)
INSERT INTO changed SELECT * FROM up;

CREATE TEMP TABLE touched AS
SELECT DISTINCT session_id FROM claude.transcripts
WHERE :'full' = '1' OR transcript_id IN (SELECT transcript_id FROM changed);

-- Events of touched sessions; ce = only the lines that changed (or all of them on a full rebuild).
CREATE TEMP VIEW te AS
SELECT e.*, t.session_id, t.kind AS transcript_kind, t.file_created_at
FROM claude.events e JOIN claude.transcripts t USING (transcript_id)
WHERE t.session_id IN (SELECT session_id FROM touched);

CREATE TEMP VIEW ce AS
SELECT * FROM te WHERE :'full' = '1' OR event_id IN (SELECT event_id FROM changed);

UPDATE claude.events c SET parent_event_id = p.event_id
FROM claude.events p
WHERE c.transcript_id IN (SELECT transcript_id FROM claude.transcripts WHERE session_id IN (SELECT session_id FROM touched))
  AND p.transcript_id = c.transcript_id AND p.uuid = c.parent_uuid
  AND c.parent_event_id IS DISTINCT FROM p.event_id;

-- ---------------------------------------------------------------- api responses
INSERT INTO claude.api_responses (api_message_id, request_id, model, stop_reason, input_tokens, output_tokens, thinking_tokens,
                                  cache_creation_input_tokens, cache_read_input_tokens, service_tier, first_seen_session_id, created_at, usage)
SELECT id, request_id, model, stop_reason::claude.stop_reason,
       (usage ->> 'input_tokens')::int, (usage ->> 'output_tokens')::int,
       (usage -> 'output_tokens_details' ->> 'thinking_tokens')::int,
       (usage ->> 'cache_creation_input_tokens')::int, (usage ->> 'cache_read_input_tokens')::int,
       usage ->> 'service_tier', first_session, created_at, usage
FROM (
  SELECT raw -> 'message' ->> 'id' AS id,
         (array_agg(raw ->> 'requestId' ORDER BY occurred_at DESC, line_no DESC) FILTER (WHERE raw ->> 'requestId' IS NOT NULL))[1] AS request_id,
         (array_agg(raw -> 'message' ->> 'model' ORDER BY occurred_at DESC, line_no DESC))[1] AS model,
         (array_agg(raw -> 'message' ->> 'stop_reason' ORDER BY occurred_at DESC, line_no DESC) FILTER (WHERE raw -> 'message' ->> 'stop_reason' IS NOT NULL))[1] AS stop_reason,
         (array_agg(raw -> 'message' -> 'usage' ORDER BY occurred_at DESC, line_no DESC) FILTER (WHERE raw -> 'message' -> 'usage' IS NOT NULL))[1] AS usage,
         (array_agg(session_id ORDER BY occurred_at, file_created_at, line_no))[1] AS first_session,
         min(occurred_at) AS created_at
  FROM te
  WHERE type = 'assistant' AND raw -> 'message' ->> 'id' IS NOT NULL
  GROUP BY 1
) a
ON CONFLICT (api_message_id) DO UPDATE SET
  request_id = EXCLUDED.request_id, model = EXCLUDED.model, stop_reason = EXCLUDED.stop_reason,
  input_tokens = EXCLUDED.input_tokens, output_tokens = EXCLUDED.output_tokens, thinking_tokens = EXCLUDED.thinking_tokens,
  cache_creation_input_tokens = EXCLUDED.cache_creation_input_tokens, cache_read_input_tokens = EXCLUDED.cache_read_input_tokens,
  service_tier = EXCLUDED.service_tier, usage = EXCLUDED.usage,
  first_seen_session_id = CASE WHEN EXCLUDED.created_at < api_responses.created_at THEN EXCLUDED.first_seen_session_id ELSE api_responses.first_seen_session_id END,
  created_at = least(EXCLUDED.created_at, api_responses.created_at);

-- ---------------------------------------------------------------- messages
INSERT INTO claude.messages (event_id, session_id, transcript_id, uuid, role, kind, occurred_at, text, api_message_id, model, effort,
                             permission_mode, prompt_source, origin_kind, prompt_id, source_tool_use_id, tool_use_result,
                             cwd, git_branch, cli_version, is_sidechain, is_meta)
SELECT e.event_id, e.session_id, e.transcript_id, e.uuid, e.type::text::claude.message_role,
       CASE
         WHEN e.type = 'assistant' THEN CASE
           WHEN (e.raw ->> 'isApiErrorMessage')::boolean THEN 'assistant_error'
           WHEN b.first_type IN ('thinking','redacted_thinking') THEN 'assistant_thinking'
           WHEN b.first_type = 'tool_use' THEN 'assistant_tool_use'
           ELSE 'assistant_text' END
         WHEN (e.raw ->> 'isCompactSummary')::boolean THEN 'compact_summary'
         WHEN b.has_tool_result THEN 'tool_result'
         WHEN (e.raw ->> 'isMeta')::boolean AND b.txt LIKE 'Base directory for this skill:%' THEN 'skill_body'
         WHEN (e.raw ->> 'isMeta')::boolean THEN 'meta'
         WHEN b.txt ~ '<command-name>' THEN 'slash_command'
         WHEN b.txt ~ '^\s*<local-command-' THEN 'command_output'
         WHEN e.raw -> 'origin' ->> 'kind' = 'task-notification' OR b.txt ~ '^\s*<task-notification>' THEN 'task_notification'
         ELSE 'prompt'
       END::claude.message_kind,
       e.occurred_at, b.txt,
       CASE WHEN e.type = 'assistant' THEN e.raw -> 'message' ->> 'id' END,
       e.raw -> 'message' ->> 'model',
       (e.raw ->> 'effort')::claude.effort_level,
       (e.raw ->> 'permissionMode')::claude.permission_mode,
       (e.raw ->> 'promptSource')::claude.prompt_source,
       (e.raw -> 'origin' ->> 'kind')::claude.origin_kind,
       e.raw ->> 'promptId', e.raw ->> 'sourceToolUseID', e.raw -> 'toolUseResult',
       e.raw ->> 'cwd', e.raw ->> 'gitBranch', e.raw ->> 'version',
       coalesce(e.is_sidechain, false), coalesce((e.raw ->> 'isMeta')::boolean, false)
FROM ce e
CROSS JOIN LATERAL (
  SELECT string_agg(claude.block_text(x.b), E'\n' ORDER BY x.o) AS txt,
         (array_agg(x.b ->> 'type' ORDER BY x.o))[1] AS first_type,
         bool_or(x.b ->> 'type' = 'tool_result') AS has_tool_result
  FROM jsonb_array_elements(claude.message_blocks(e.raw)) WITH ORDINALITY x(b, o)
) b
WHERE e.type IN ('user','assistant') AND e.uuid IS NOT NULL
ON CONFLICT (event_id) DO UPDATE SET
  role = EXCLUDED.role, kind = EXCLUDED.kind, occurred_at = EXCLUDED.occurred_at, text = EXCLUDED.text,
  api_message_id = EXCLUDED.api_message_id, model = EXCLUDED.model, effort = EXCLUDED.effort,
  permission_mode = EXCLUDED.permission_mode, prompt_source = EXCLUDED.prompt_source, origin_kind = EXCLUDED.origin_kind,
  prompt_id = EXCLUDED.prompt_id, source_tool_use_id = EXCLUDED.source_tool_use_id, tool_use_result = EXCLUDED.tool_use_result,
  cwd = EXCLUDED.cwd, git_branch = EXCLUDED.git_branch, cli_version = EXCLUDED.cli_version,
  is_sidechain = EXCLUDED.is_sidechain, is_meta = EXCLUDED.is_meta;

INSERT INTO claude.content_blocks (event_id, block_index, type, text, tool_use_id, tool_name, is_error, raw)
SELECT m.event_id, (x.o - 1)::int, (x.b ->> 'type')::claude.content_block_type, claude.block_text(x.b),
       coalesce(x.b ->> 'tool_use_id', CASE WHEN x.b ->> 'type' = 'tool_use' THEN x.b ->> 'id' END),
       x.b ->> 'name', (x.b ->> 'is_error')::boolean, x.b
FROM ce e
JOIN claude.messages m USING (event_id)
CROSS JOIN LATERAL jsonb_array_elements(claude.message_blocks(e.raw)) WITH ORDINALITY x(b, o)
WHERE x.b ->> 'type' IS NOT NULL
ON CONFLICT (event_id, block_index) DO UPDATE SET
  type = EXCLUDED.type, text = EXCLUDED.text, tool_use_id = EXCLUDED.tool_use_id,
  tool_name = EXCLUDED.tool_name, is_error = EXCLUDED.is_error, raw = EXCLUDED.raw;

-- ---------------------------------------------------------------- tools and tool calls
INSERT INTO claude.tools (tool_name, kind, mcp_server, first_seen_at)
SELECT b.tool_name,
       CASE WHEN b.tool_name LIKE 'mcp\_\_%' THEN 'mcp' ELSE 'builtin' END::claude.tool_kind,
       CASE WHEN b.tool_name LIKE 'mcp\_\_%' THEN split_part(b.tool_name, '__', 2) END,
       min(m.occurred_at)
FROM claude.content_blocks b JOIN claude.messages m USING (event_id)
WHERE b.type = 'tool_use' AND b.tool_name IS NOT NULL AND m.session_id IN (SELECT session_id FROM touched)
GROUP BY b.tool_name
ON CONFLICT (tool_name) DO UPDATE SET first_seen_at = least(tools.first_seen_at, EXCLUDED.first_seen_at);

INSERT INTO claude.tool_calls (session_id, transcript_id, tool_use_id, tool_name, input, call_event_id, call_block_index, called_at,
                               result_event_id, result_block_index, result_text, result_content, structured_result, is_error, returned_at, status)
SELECT c.session_id, c.transcript_id, c.tool_use_id, c.tool_name, c.raw -> 'input', c.event_id, c.block_index, c.occurred_at,
       r.event_id, r.block_index, r.text, r.raw -> 'content', r.tool_use_result, r.is_error, r.occurred_at,
       CASE WHEN r.event_id IS NULL THEN 'pending' WHEN coalesce(r.is_error, false) THEN 'error' ELSE 'success' END::claude.tool_call_status
FROM (
  SELECT DISTINCT ON (m.session_id, b.tool_use_id) m.session_id, m.transcript_id, m.occurred_at, b.*
  FROM claude.content_blocks b JOIN claude.messages m USING (event_id)
  WHERE b.type = 'tool_use' AND b.tool_use_id IS NOT NULL AND b.tool_name IS NOT NULL
    AND m.session_id IN (SELECT session_id FROM touched)
  ORDER BY m.session_id, b.tool_use_id, m.occurred_at, b.event_id
) c
LEFT JOIN (
  SELECT DISTINCT ON (m.session_id, b.tool_use_id) m.session_id, m.occurred_at, m.tool_use_result, b.*
  FROM claude.content_blocks b JOIN claude.messages m USING (event_id)
  WHERE b.type = 'tool_result' AND b.tool_use_id IS NOT NULL
    AND m.session_id IN (SELECT session_id FROM touched)
  ORDER BY m.session_id, b.tool_use_id, m.occurred_at, b.event_id
) r ON r.session_id = c.session_id AND r.tool_use_id = c.tool_use_id
ON CONFLICT (session_id, tool_use_id) DO UPDATE SET
  transcript_id = EXCLUDED.transcript_id, tool_name = EXCLUDED.tool_name, input = EXCLUDED.input,
  call_event_id = EXCLUDED.call_event_id, call_block_index = EXCLUDED.call_block_index, called_at = EXCLUDED.called_at,
  result_event_id = EXCLUDED.result_event_id, result_block_index = EXCLUDED.result_block_index,
  result_text = EXCLUDED.result_text, result_content = EXCLUDED.result_content, structured_result = EXCLUDED.structured_result,
  is_error = EXCLUDED.is_error, returned_at = EXCLUDED.returned_at, status = EXCLUDED.status;

UPDATE claude.transcripts t SET spawned_by_tool_call_id = c.tool_call_id
FROM claude.tool_calls c
WHERE t.session_id IN (SELECT session_id FROM touched) AND t.kind = 'subagent'
  AND c.session_id = t.session_id AND c.tool_name IN ('Agent','Task')
  AND jsonb_typeof(c.structured_result) = 'object' AND c.structured_result ->> 'agentId' = t.agent_id
  AND t.spawned_by_tool_call_id IS DISTINCT FROM c.tool_call_id;

-- ---------------------------------------------------------------- slash commands and skills
INSERT INTO claude.slash_commands (event_id, session_id, command_name, args, occurred_at)
SELECT m.event_id, m.session_id,
       substring(m.text FROM '<command-name>([^<]*)</command-name>'),
       nullif(substring(m.text FROM '<command-args>(.*?)</command-args>'), ''),
       m.occurred_at
FROM claude.messages m
WHERE m.kind = 'slash_command' AND m.session_id IN (SELECT session_id FROM touched)
  AND m.text ~ '<command-name>[^<]+</command-name>'
ON CONFLICT (event_id) DO UPDATE SET command_name = EXCLUDED.command_name, args = EXCLUDED.args;

INSERT INTO claude.skill_invocations (session_id, source, skill_name, args, tool_call_id, skill_body_event_id, skill_base_dir, invoked_at)
SELECT c.session_id, 'skill_tool', coalesce(c.input ->> 'skill', c.input ->> 'command'), c.input ->> 'args', c.tool_call_id,
       body.event_id, substring(body.text FROM '^Base directory for this skill: ([^\n]+)'), c.called_at
FROM claude.tool_calls c
LEFT JOIN LATERAL (
  SELECT m.event_id, m.text FROM claude.messages m
  WHERE m.session_id = c.session_id AND m.source_tool_use_id = c.tool_use_id AND m.kind = 'skill_body'
  ORDER BY m.occurred_at LIMIT 1
) body ON true
WHERE c.tool_name = 'Skill' AND c.session_id IN (SELECT session_id FROM touched)
  AND coalesce(c.input ->> 'skill', c.input ->> 'command') IS NOT NULL
ON CONFLICT (tool_call_id) DO UPDATE SET
  skill_name = EXCLUDED.skill_name, args = EXCLUDED.args, skill_body_event_id = EXCLUDED.skill_body_event_id,
  skill_base_dir = EXCLUDED.skill_base_dir, invoked_at = EXCLUDED.invoked_at;

INSERT INTO claude.skill_invocations (session_id, source, skill_name, args, slash_command_event_id, skill_body_event_id, skill_base_dir, invoked_at)
SELECT DISTINCT ON (sc.event_id)
       sc.session_id, 'slash_command', ltrim(sc.command_name, '/'), sc.args, sc.event_id,
       body.event_id, substring(body.text FROM '^Base directory for this skill: ([^\n]+)'), sc.occurred_at
FROM claude.slash_commands sc
JOIN claude.events child ON child.parent_event_id = sc.event_id
JOIN claude.messages body ON body.event_id = child.event_id AND body.kind = 'skill_body'
WHERE sc.session_id IN (SELECT session_id FROM touched)
ORDER BY sc.event_id, body.occurred_at
ON CONFLICT (slash_command_event_id) DO UPDATE SET
  skill_name = EXCLUDED.skill_name, args = EXCLUDED.args, skill_body_event_id = EXCLUDED.skill_body_event_id,
  skill_base_dir = EXCLUDED.skill_base_dir;

INSERT INTO claude.pr_links (session_id, pr_url, pr_number, pr_repository, first_seen_at)
SELECT session_id, raw ->> 'prUrl', max((raw ->> 'prNumber')::int), max(raw ->> 'prRepository'), min(claude.try_ts(raw ->> 'timestamp'))
FROM te WHERE type::text = 'pr-link' AND raw ->> 'prUrl' IS NOT NULL
GROUP BY 1, 2
ON CONFLICT (session_id, pr_url) DO UPDATE SET first_seen_at = least(pr_links.first_seen_at, EXCLUDED.first_seen_at);

-- ---------------------------------------------------------------- forks: copied history keeps its uuids and timestamps, the older file is the original
UPDATE claude.messages m SET is_inherited = x.inh
FROM (
  SELECT m.event_id, EXISTS (
           SELECT 1 FROM claude.messages o
           JOIN claude.transcripts ot ON ot.transcript_id = o.transcript_id
           WHERE o.uuid = m.uuid AND o.session_id <> m.session_id AND ot.file_created_at < mt.file_created_at) AS inh
  FROM claude.messages m JOIN claude.transcripts mt ON mt.transcript_id = m.transcript_id
  WHERE m.session_id IN (SELECT session_id FROM touched)
) x
WHERE m.event_id = x.event_id AND m.is_inherited IS DISTINCT FROM x.inh;

UPDATE claude.tool_calls c SET is_inherited = m.is_inherited
FROM claude.messages m
WHERE m.event_id = c.call_event_id AND c.session_id IN (SELECT session_id FROM touched) AND c.is_inherited IS DISTINCT FROM m.is_inherited;

UPDATE claude.skill_invocations s SET is_inherited = coalesce(c.is_inherited, m.is_inherited, false)
FROM claude.skill_invocations s2
LEFT JOIN claude.tool_calls c ON c.tool_call_id = s2.tool_call_id
LEFT JOIN claude.messages m ON m.event_id = s2.slash_command_event_id
WHERE s.skill_invocation_id = s2.skill_invocation_id AND s.session_id IN (SELECT session_id FROM touched);

UPDATE claude.sessions s SET forked_from_session_id = x.parent
FROM (
  SELECT DISTINCT ON (m.session_id) m.session_id, o.session_id AS parent
  FROM claude.messages m
  JOIN claude.transcripts mt ON mt.transcript_id = m.transcript_id
  JOIN claude.messages o ON o.uuid = m.uuid AND o.session_id <> m.session_id
  JOIN claude.transcripts ot ON ot.transcript_id = o.transcript_id
  WHERE m.session_id IN (SELECT session_id FROM touched) AND ot.file_created_at < mt.file_created_at
  ORDER BY m.session_id, ot.file_created_at DESC
) x
WHERE s.session_id = x.session_id AND s.forked_from_session_id IS DISTINCT FROM x.parent;

-- ---------------------------------------------------------------- session attributes (main transcript first, latest line wins)
UPDATE claude.sessions s SET
  ai_title          = coalesce(x.ai_title, s.ai_title),
  custom_title      = coalesce(x.custom_title, s.custom_title),
  agent_name        = coalesce(x.agent_name, s.agent_name),
  last_prompt       = coalesce(x.last_prompt, s.last_prompt),
  cwd               = coalesce(x.cwd, s.cwd),
  git_branch        = coalesce(x.git_branch, s.git_branch),
  cli_version       = coalesce(x.cli_version, s.cli_version),
  entrypoint        = coalesce(x.entrypoint::claude.entrypoint, s.entrypoint),
  account_uuid      = coalesce(claude.try_uuid(x.account), s.account_uuid),
  organization_uuid = coalesce(claude.try_uuid(x.org), s.organization_uuid),
  cost_usd          = coalesce((x.cost ->> 'totalCostUSD')::numeric, s.cost_usd),
  lines_added       = coalesce((x.cost ->> 'totalLinesAdded')::int, s.lines_added),
  lines_removed     = coalesce((x.cost ->> 'totalLinesRemoved')::int, s.lines_removed),
  continued_in_session_id = coalesce((SELECT session_id FROM claude.sessions c WHERE c.session_id = claude.try_uuid(x.continued_in)), s.continued_in_session_id),
  started_at        = coalesce(x.own_start, x.any_start),
  ended_at          = x.any_end,
  last_ingested_at  = now()
FROM (
  SELECT te.session_id,
    (array_agg(raw ->> 'aiTitle'      ORDER BY transcript_kind, line_no DESC) FILTER (WHERE type::text = 'ai-title'))[1]       AS ai_title,
    (array_agg(raw ->> 'customTitle'  ORDER BY transcript_kind, line_no DESC) FILTER (WHERE type::text = 'custom-title'))[1]   AS custom_title,
    (array_agg(raw ->> 'agentName'    ORDER BY transcript_kind, line_no DESC) FILTER (WHERE type::text = 'agent-name'))[1]     AS agent_name,
    (array_agg(raw ->> 'lastPrompt'   ORDER BY transcript_kind, line_no DESC) FILTER (WHERE type::text = 'last-prompt'))[1]    AS last_prompt,
    (array_agg(raw ->> 'accountUuid'  ORDER BY transcript_kind, line_no DESC) FILTER (WHERE type::text = 'session-owner'))[1]  AS account,
    (array_agg(raw ->> 'organizationUuid' ORDER BY transcript_kind, line_no DESC) FILTER (WHERE type::text = 'session-owner'))[1] AS org,
    (array_agg(raw                    ORDER BY transcript_kind, line_no DESC) FILTER (WHERE type::text = 'cost-state'))[1]     AS cost,
    (array_agg(raw ->> 'continuedInSessionId' ORDER BY line_no DESC) FILTER (WHERE type::text = 'continued-in'))[1]          AS continued_in,
    (array_agg(raw ->> 'cwd'          ORDER BY transcript_kind, line_no DESC) FILTER (WHERE raw ? 'cwd'))[1]                   AS cwd,
    (array_agg(raw ->> 'gitBranch'    ORDER BY transcript_kind, line_no DESC) FILTER (WHERE raw ? 'gitBranch'))[1]             AS git_branch,
    (array_agg(raw ->> 'version'      ORDER BY transcript_kind, line_no DESC) FILTER (WHERE raw ? 'version'))[1]               AS cli_version,
    (array_agg(raw ->> 'entrypoint'   ORDER BY transcript_kind, line_no DESC) FILTER (WHERE raw ? 'entrypoint'))[1]            AS entrypoint,
    min(occurred_at) AS any_start,
    max(occurred_at) AS any_end,
    (SELECT min(m.occurred_at) FROM claude.messages m WHERE m.session_id = te.session_id AND NOT m.is_inherited) AS own_start
  FROM te
  GROUP BY te.session_id
) x
WHERE s.session_id = x.session_id;

UPDATE claude.projects p SET cwd = x.cwd
FROM (SELECT project_id, mode() WITHIN GROUP (ORDER BY cwd) AS cwd FROM claude.sessions WHERE cwd IS NOT NULL GROUP BY project_id) x
WHERE p.project_id = x.project_id AND p.cwd IS DISTINCT FROM x.cwd;

UPDATE claude.ingest_runs SET
  status          = 'success',
  finished_at     = clock_timestamp(),
  events_inserted = (SELECT count(*) FROM changed WHERE inserted),
  events_updated  = (SELECT count(*) FROM changed WHERE NOT inserted)
WHERE run_id = :run_id;

COMMIT;

-- The built-in PGlite is one shared session, so temp tables would outlive the run.
DROP TABLE IF EXISTS src, files, agent_meta, changed, touched CASCADE;

SELECT run_id, files_seen, lines_seen, lines_invalid, events_inserted, events_updated,
       round(extract(epoch FROM finished_at - started_at)::numeric, 1) AS seconds
FROM claude.ingest_runs WHERE run_id = :run_id;

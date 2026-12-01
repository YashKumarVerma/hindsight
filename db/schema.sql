-- Claude Code transcript archive. Idempotent: safe to run on every ingest.
-- Source: ~/.claude/projects/<project-dir>/<session>.jsonl and <session>/subagents/agent-<id>.jsonl

CREATE SCHEMA IF NOT EXISTS claude;
COMMENT ON SCHEMA claude IS 'Archive of Claude Code conversations ingested from ~/.claude/projects JSONL transcripts. Rows are never deleted when Claude Code cleans up old transcript files, so this schema outlives the source.';

-- ---------------------------------------------------------------- enums
DO $$
DECLARE
  e record;
BEGIN
  FOR e IN SELECT * FROM (VALUES
    ('transcript_kind',          ARRAY['main','subagent']),
    ('event_type',               ARRAY['unknown','user','assistant','attachment','system','summary']),
    ('message_role',             ARRAY['user','assistant']),
    ('message_kind',             ARRAY['prompt','slash_command','command_output','task_notification','tool_result','skill_body','meta','compact_summary','assistant_text','assistant_thinking','assistant_tool_use','assistant_error']),
    ('content_block_type',       ARRAY['text','thinking','redacted_thinking','tool_use','tool_result','image','document','tool_reference']),
    ('tool_kind',                ARRAY['builtin','mcp']),
    ('tool_call_status',         ARRAY['pending','success','error']),
    ('skill_invocation_source',  ARRAY['skill_tool','slash_command']),
    ('permission_mode',          ARRAY['default','auto','acceptEdits','bypassPermissions','plan']),
    ('stop_reason',              ARRAY['end_turn','tool_use','max_tokens','stop_sequence','refusal','pause_turn']),
    ('entrypoint',               ARRAY['cli','claude-desktop','sdk-cli']),
    ('effort_level',             ARRAY['low','medium','high','xhigh','max']),
    ('prompt_source',            ARRAY['typed','system','sdk','queued']),
    ('origin_kind',              ARRAY['human','task-notification','peer','coordinator'])
  ) AS t(name, vals) LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_type t JOIN pg_namespace n ON n.oid = t.typnamespace
                   WHERE n.nspname = 'claude' AND t.typname = e.name) THEN
      EXECUTE format('CREATE TYPE claude.%I AS ENUM (%s)', e.name,
                     (SELECT string_agg(quote_literal(v), ',') FROM unnest(e.vals) v));
    END IF;
  END LOOP;
END $$;

COMMENT ON TYPE claude.transcript_kind IS 'main = the session file itself; subagent = a subagents/agent-<id>.jsonl spawned by the Agent tool.';
COMMENT ON TYPE claude.event_type IS 'Top-level "type" of a JSONL line. Grows automatically when Claude Code adds new line types.';
COMMENT ON TYPE claude.message_kind IS 'What a user/assistant line really is. Only "prompt" and "slash_command" are things a human typed; tool_result and skill_body are user-role lines written by Claude Code.';
COMMENT ON TYPE claude.content_block_type IS 'Anthropic Messages API content block type.';
COMMENT ON TYPE claude.tool_call_status IS 'pending = no tool_result recorded (interrupted or session ended mid-call).';
COMMENT ON TYPE claude.skill_invocation_source IS 'skill_tool = Claude called the Skill tool; slash_command = the user typed /<skill>.';

-- Adds enum values seen in new data. ALTER TYPE ADD VALUE must commit before use, so ingest calls this outside the main transaction.
CREATE OR REPLACE FUNCTION claude.sync_enum(typ regtype, vals text[]) RETURNS int
LANGUAGE plpgsql AS $$
DECLARE v text; n int := 0;
BEGIN
  FOREACH v IN ARRAY vals LOOP
    IF v IS NOT NULL AND NOT EXISTS (SELECT 1 FROM pg_enum WHERE enumtypid = typ AND enumlabel = v) THEN
      EXECUTE format('ALTER TYPE %s ADD VALUE %L', typ, v);
      n := n + 1;
    END IF;
  END LOOP;
  RETURN n;
END $$;
COMMENT ON FUNCTION claude.sync_enum IS 'Adds any missing labels to an enum so unseen Claude Code values never fail an ingest.';

CREATE OR REPLACE FUNCTION claude.try_uuid(t text) RETURNS uuid LANGUAGE sql IMMUTABLE AS
$$ SELECT CASE WHEN t ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN t::uuid END $$;

CREATE OR REPLACE FUNCTION claude.try_ts(t text) RETURNS timestamptz LANGUAGE sql STABLE AS
$$ SELECT CASE WHEN pg_input_is_valid(t, 'timestamptz') THEN t::timestamptz END $$;

CREATE OR REPLACE FUNCTION claude.message_blocks(raw jsonb) RETURNS jsonb LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE jsonb_typeof(raw -> 'message' -> 'content')
           WHEN 'array'  THEN raw -> 'message' -> 'content'
           WHEN 'string' THEN jsonb_build_array(jsonb_build_object('type', 'text', 'text', raw -> 'message' -> 'content'))
           ELSE '[]'::jsonb END $$;
COMMENT ON FUNCTION claude.message_blocks IS 'message.content as an array of blocks; a plain-string prompt becomes one text block.';

CREATE OR REPLACE FUNCTION claude.block_text(b jsonb) RETURNS text LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE b ->> 'type'
           WHEN 'text'        THEN b ->> 'text'
           WHEN 'thinking'    THEN nullif(b ->> 'thinking', '')
           WHEN 'tool_result' THEN CASE jsonb_typeof(b -> 'content')
                                     WHEN 'string' THEN b ->> 'content'
                                     WHEN 'array'  THEN (SELECT string_agg(x ->> 'text', E'\n') FROM jsonb_array_elements(b -> 'content') x WHERE x ->> 'type' = 'text')
                                   END
         END $$;
COMMENT ON FUNCTION claude.block_text IS 'Readable text of one content block. Null for tool_use, images and empty (redacted) thinking.';

-- ---------------------------------------------------------------- staging
CREATE UNLOGGED TABLE IF NOT EXISTS claude.stage_lines (
  path    text NOT NULL,
  line_no int  NOT NULL,
  line    text
);
COMMENT ON TABLE claude.stage_lines IS 'Raw lines of every source file for the current ingest run. Truncated at the start of each run.';

CREATE UNLOGGED TABLE IF NOT EXISTS claude.stage_files (
  path         text PRIMARY KEY,
  created_at   timestamptz,
  modified_at  timestamptz,
  size_bytes   bigint
);
COMMENT ON TABLE claude.stage_files IS 'stat() of every source file for the current ingest run.';

-- ---------------------------------------------------------------- core
CREATE TABLE IF NOT EXISTS claude.ingest_runs (
  run_id          bigserial PRIMARY KEY,
  started_at      timestamptz NOT NULL DEFAULT now(),
  finished_at     timestamptz,
  files_seen      int,
  lines_seen      int,
  lines_invalid   int,
  events_inserted int,
  events_updated  int
);
COMMENT ON TABLE claude.ingest_runs IS 'One row per ingest run. lines_invalid counts unparseable lines, normally a half-written last line of a live session that the next run picks up.';

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type t JOIN pg_namespace n ON n.oid = t.typnamespace WHERE n.nspname = 'claude' AND t.typname = 'ingest_status') THEN
    CREATE TYPE claude.ingest_status AS ENUM ('running', 'success', 'failed');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_type t JOIN pg_namespace n ON n.oid = t.typnamespace WHERE n.nspname = 'claude' AND t.typname = 'ingest_trigger') THEN
    CREATE TYPE claude.ingest_trigger AS ENUM ('manual', 'cron', 'ui');
  END IF;
END $$;
COMMENT ON TYPE claude.ingest_status IS 'running rows older than an hour were killed mid-run (machine slept, process killed).';
SELECT claude.sync_enum('claude.ingest_trigger', ARRAY['manual','cron','ui','auto']);
COMMENT ON TYPE claude.ingest_trigger IS 'manual = ingest.sh from a shell, cron = the nightly launchd job, ui = the Sync button, auto = the every-5-minutes sync while Hindsight is open.';

ALTER TABLE claude.ingest_runs ADD COLUMN IF NOT EXISTS source claude.ingest_trigger NOT NULL DEFAULT 'manual';
ALTER TABLE claude.ingest_runs ADD COLUMN IF NOT EXISTS status claude.ingest_status NOT NULL DEFAULT 'success';
ALTER TABLE claude.ingest_runs ALTER COLUMN status SET DEFAULT 'running';
ALTER TABLE claude.ingest_runs ADD COLUMN IF NOT EXISTS error text;
COMMENT ON COLUMN claude.ingest_runs.source IS 'What started the run.';
COMMENT ON COLUMN claude.ingest_runs.error IS 'Last lines of stderr when the run failed.';

CREATE TABLE IF NOT EXISTS claude.projects (
  project_id serial PRIMARY KEY,
  dir_name   text NOT NULL UNIQUE,
  cwd        text
);
COMMENT ON TABLE claude.projects IS 'A working directory Claude Code was started in. One folder under ~/.claude/projects.';
COMMENT ON COLUMN claude.projects.dir_name IS 'Folder name: the cwd with "/" and "." replaced by "-".';
COMMENT ON COLUMN claude.projects.cwd IS 'Most common cwd recorded in this project''s events.';

CREATE TABLE IF NOT EXISTS claude.sessions (
  session_id               uuid PRIMARY KEY,
  project_id               int NOT NULL REFERENCES claude.projects,
  ai_title                 text,
  custom_title             text,
  agent_name               text,
  last_prompt              text,
  cwd                      text,
  git_branch               text,
  cli_version              text,
  entrypoint               claude.entrypoint,
  started_at               timestamptz,
  ended_at                 timestamptz,
  account_uuid             uuid,
  organization_uuid        uuid,
  cost_usd                 numeric(12,6),
  lines_added              int,
  lines_removed            int,
  forked_from_session_id   uuid REFERENCES claude.sessions,
  continued_in_session_id  uuid REFERENCES claude.sessions,
  first_ingested_at        timestamptz NOT NULL DEFAULT now(),
  last_ingested_at         timestamptz NOT NULL DEFAULT now()
);
COMMENT ON TABLE claude.sessions IS 'One Claude Code conversation (one <session>.jsonl), including its subagents.';
COMMENT ON COLUMN claude.sessions.ai_title IS 'Latest title Claude Code generated for the session (ai-title line).';
COMMENT ON COLUMN claude.sessions.custom_title IS 'Title set by the user with /rename (custom-title line).';
COMMENT ON COLUMN claude.sessions.agent_name IS 'Name from an agent-name line, set for background/named agent sessions.';
COMMENT ON COLUMN claude.sessions.cost_usd IS 'totalCostUSD from the last cost-state line. Null when Claude Code did not write one.';
COMMENT ON COLUMN claude.sessions.forked_from_session_id IS 'Session this one copied its history from (/fork, resume, continue). Inferred from shared message uuids.';
COMMENT ON COLUMN claude.sessions.continued_in_session_id IS 'Session this one was continued in, from a continued-in line.';

ALTER TABLE claude.sessions ADD COLUMN IF NOT EXISTS is_analyzed boolean NOT NULL DEFAULT false;
ALTER TABLE claude.sessions ADD COLUMN IF NOT EXISTS analyzed_at timestamptz;
CREATE INDEX IF NOT EXISTS sessions_not_analyzed_idx ON claude.sessions (ended_at) WHERE NOT is_analyzed;
COMMENT ON COLUMN claude.sessions.is_analyzed IS 'Set by the analysis step once this conversation has been analysed. Ingest never writes it, so re-syncs keep it.';
COMMENT ON COLUMN claude.sessions.analyzed_at IS 'When the analysis step last finished for this conversation.';
ALTER TABLE claude.sessions ADD COLUMN IF NOT EXISTS analysis_blocked text;
COMMENT ON COLUMN claude.sessions.analysis_blocked IS 'Set when Claude''s safeguards refused to analyse this conversation (e.g. cyber). The conversation counts as analysed and is left out of every pending queue, so batch runs stop paying for the same refusal. A manual Analyse still retries it.';

CREATE TABLE IF NOT EXISTS claude.transcripts (
  transcript_id            serial PRIMARY KEY,
  session_id               uuid NOT NULL REFERENCES claude.sessions,
  kind                     claude.transcript_kind NOT NULL,
  agent_id                 text,
  agent_type               text,
  agent_description        text,
  spawned_by_tool_call_id  bigint,
  file_path                text NOT NULL UNIQUE,
  file_created_at          timestamptz,
  file_modified_at         timestamptz,
  file_size_bytes          bigint,
  line_count               int,
  last_ingested_at         timestamptz NOT NULL DEFAULT now(),
  CHECK ((kind = 'main') = (agent_id IS NULL))
);
COMMENT ON TABLE claude.transcripts IS 'One source JSONL file. Each session has one main transcript and zero or more subagent transcripts.';
COMMENT ON COLUMN claude.transcripts.file_path IS 'Path relative to ~/.claude/projects.';
COMMENT ON COLUMN claude.transcripts.file_created_at IS 'File birth time. Decides fork direction: copied lines keep their original timestamps, so only the file age tells parent from child.';
COMMENT ON COLUMN claude.transcripts.agent_type IS 'subagent_type from agent-<id>.meta.json, e.g. general-purpose, Explore.';
COMMENT ON COLUMN claude.transcripts.spawned_by_tool_call_id IS 'The Agent tool call in the parent transcript that started this subagent.';

CREATE TABLE IF NOT EXISTS claude.events (
  event_id         bigserial PRIMARY KEY,
  transcript_id    int NOT NULL REFERENCES claude.transcripts,
  line_no          int NOT NULL,
  uuid             uuid,
  parent_uuid      uuid,
  parent_event_id  bigint REFERENCES claude.events,
  type             claude.event_type NOT NULL,
  subtype          text,
  occurred_at      timestamptz,
  is_sidechain     boolean,
  raw              jsonb NOT NULL,
  UNIQUE (transcript_id, line_no)
);
CREATE INDEX IF NOT EXISTS events_uuid_idx ON claude.events (transcript_id, uuid);
CREATE INDEX IF NOT EXISTS events_type_idx ON claude.events (type, subtype);
CREATE INDEX IF NOT EXISTS events_raw_gin ON claude.events USING gin (raw jsonb_path_ops);
COMMENT ON TABLE claude.events IS 'Every JSONL line, untouched in raw. All other tables are derived from this one.';
COMMENT ON COLUMN claude.events.line_no IS '1-based line number in the source file. (transcript_id, line_no) is the idempotency key.';
COMMENT ON COLUMN claude.events.uuid IS 'Line uuid. Unique within a transcript only: forked sessions copy lines with the same uuid.';
COMMENT ON COLUMN claude.events.parent_event_id IS 'Event this one follows in the conversation tree (parentUuid resolved within the same transcript).';
COMMENT ON COLUMN claude.events.subtype IS 'attachment.type for attachments, subtype for system lines, operation for queue-operation lines.';

CREATE TABLE IF NOT EXISTS claude.api_responses (
  api_message_id               text PRIMARY KEY,
  request_id                   text,
  model                        text,
  stop_reason                  claude.stop_reason,
  input_tokens                 int,
  output_tokens                int,
  thinking_tokens              int,
  cache_creation_input_tokens  int,
  cache_read_input_tokens      int,
  service_tier                 text,
  first_seen_session_id        uuid REFERENCES claude.sessions,
  created_at                   timestamptz,
  usage                        jsonb
);
COMMENT ON TABLE claude.api_responses IS 'One Anthropic API response (msg_...). Claude Code writes one JSONL line per content block, so several messages rows point here. Sum tokens from this table, not from messages.';
COMMENT ON COLUMN claude.api_responses.first_seen_session_id IS 'Session that made the request. Forked sessions carry copies of the same response.';

CREATE TABLE IF NOT EXISTS claude.messages (
  event_id            bigint PRIMARY KEY REFERENCES claude.events,
  session_id          uuid NOT NULL REFERENCES claude.sessions,
  transcript_id       int NOT NULL REFERENCES claude.transcripts,
  uuid                uuid NOT NULL,
  role                claude.message_role NOT NULL,
  kind                claude.message_kind NOT NULL,
  occurred_at         timestamptz,
  text                text,
  api_message_id      text REFERENCES claude.api_responses,
  model               text,
  effort              claude.effort_level,
  permission_mode     claude.permission_mode,
  prompt_source       claude.prompt_source,
  origin_kind         claude.origin_kind,
  prompt_id           text,
  source_tool_use_id  text,
  tool_use_result     jsonb,
  cwd                 text,
  git_branch          text,
  cli_version         text,
  is_sidechain        boolean NOT NULL DEFAULT false,
  is_meta             boolean NOT NULL DEFAULT false,
  is_inherited        boolean NOT NULL DEFAULT false
);
CREATE INDEX IF NOT EXISTS messages_session_idx ON claude.messages (session_id, occurred_at);
CREATE INDEX IF NOT EXISTS messages_kind_idx ON claude.messages (kind);
CREATE INDEX IF NOT EXISTS messages_uuid_idx ON claude.messages (uuid);
CREATE INDEX IF NOT EXISTS messages_source_tool_idx ON claude.messages (session_id, source_tool_use_id) WHERE source_tool_use_id IS NOT NULL;
COMMENT ON TABLE claude.messages IS 'Every user and assistant line. Filter kind IN (prompt, slash_command) for what you typed, kind = assistant_text for what Claude said.';
COMMENT ON COLUMN claude.messages.text IS 'Plain text of the line: typed prompt, assistant text, thinking, or tool result text. Null for tool_use lines.';
COMMENT ON COLUMN claude.messages.source_tool_use_id IS 'For skill_body lines: the Skill tool call that loaded the skill.';
COMMENT ON COLUMN claude.messages.tool_use_result IS 'Structured tool output Claude Code stores next to the tool_result block (stdout/stderr for Bash, agent stats for Agent, etc).';
COMMENT ON COLUMN claude.messages.is_inherited IS 'True when the line was copied in from the session this one forked from. Exclude to avoid counting history twice.';

CREATE TABLE IF NOT EXISTS claude.content_blocks (
  event_id      bigint NOT NULL REFERENCES claude.messages,
  block_index   int NOT NULL,
  type          claude.content_block_type NOT NULL,
  text          text,
  tool_use_id   text,
  tool_name     text,
  is_error      boolean,
  raw           jsonb NOT NULL,
  PRIMARY KEY (event_id, block_index)
);
CREATE INDEX IF NOT EXISTS content_blocks_tool_use_idx ON claude.content_blocks (tool_use_id) WHERE tool_use_id IS NOT NULL;
COMMENT ON TABLE claude.content_blocks IS 'Each block of message.content. A plain-string user prompt is stored as one text block at index 0.';

CREATE TABLE IF NOT EXISTS claude.tools (
  tool_name     text PRIMARY KEY,
  kind          claude.tool_kind NOT NULL,
  mcp_server    text,
  first_seen_at timestamptz
);
COMMENT ON TABLE claude.tools IS 'Every tool Claude has called. MCP tools are named mcp__<server>__<tool>.';

CREATE TABLE IF NOT EXISTS claude.tool_calls (
  tool_call_id        bigserial PRIMARY KEY,
  session_id          uuid NOT NULL REFERENCES claude.sessions,
  transcript_id       int NOT NULL REFERENCES claude.transcripts,
  tool_use_id         text NOT NULL,
  tool_name           text NOT NULL REFERENCES claude.tools,
  input               jsonb,
  call_event_id       bigint NOT NULL,
  call_block_index    int NOT NULL,
  called_at           timestamptz,
  result_event_id     bigint,
  result_block_index  int,
  result_text         text,
  result_content      jsonb,
  structured_result   jsonb,
  is_error            boolean,
  returned_at         timestamptz,
  status              claude.tool_call_status NOT NULL,
  is_inherited        boolean NOT NULL DEFAULT false,
  UNIQUE (session_id, tool_use_id),
  FOREIGN KEY (call_event_id, call_block_index) REFERENCES claude.content_blocks,
  FOREIGN KEY (result_event_id, result_block_index) REFERENCES claude.content_blocks
);
CREATE INDEX IF NOT EXISTS tool_calls_name_idx ON claude.tool_calls (tool_name);
COMMENT ON TABLE claude.tool_calls IS 'One tool call paired with its result. The tool_use block lives in an assistant message, the tool_result block in the next user-role line.';
COMMENT ON COLUMN claude.tool_calls.result_text IS 'Text of the tool_result. Large outputs may only be a pointer to <session>/tool-results/*.txt, which is not ingested.';
COMMENT ON COLUMN claude.tool_calls.structured_result IS 'toolUseResult from the result line: richer than result_text (exit codes, file patches, agent stats).';

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'transcripts_spawned_by_fk') THEN
    ALTER TABLE claude.transcripts ADD CONSTRAINT transcripts_spawned_by_fk
      FOREIGN KEY (spawned_by_tool_call_id) REFERENCES claude.tool_calls;
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS claude.slash_commands (
  event_id      bigint PRIMARY KEY REFERENCES claude.messages,
  session_id    uuid NOT NULL REFERENCES claude.sessions,
  command_name  text NOT NULL,
  args          text,
  occurred_at   timestamptz
);
COMMENT ON TABLE claude.slash_commands IS 'Every /command the user typed, built-in (/model, /compact) or skill.';

CREATE TABLE IF NOT EXISTS claude.skill_invocations (
  skill_invocation_id  bigserial PRIMARY KEY,
  session_id           uuid NOT NULL REFERENCES claude.sessions,
  source               claude.skill_invocation_source NOT NULL,
  skill_name           text NOT NULL,
  args                 text,
  tool_call_id         bigint UNIQUE REFERENCES claude.tool_calls,
  slash_command_event_id bigint UNIQUE REFERENCES claude.slash_commands,
  skill_body_event_id  bigint REFERENCES claude.messages,
  skill_base_dir       text,
  is_user_skill        boolean GENERATED ALWAYS AS (skill_base_dir LIKE '%/.claude/skills/%') STORED,
  invoked_at           timestamptz,
  is_inherited         boolean NOT NULL DEFAULT false,
  CHECK ((source = 'skill_tool') = (tool_call_id IS NOT NULL)),
  CHECK ((source = 'slash_command') = (slash_command_event_id IS NOT NULL))
);
COMMENT ON TABLE claude.skill_invocations IS 'Each time a skill was loaded, by Claude (Skill tool) or by you (/skill-name).';
COMMENT ON COLUMN claude.skill_invocations.skill_body_event_id IS 'The isMeta user line holding the SKILL.md text that was injected.';
COMMENT ON COLUMN claude.skill_invocations.skill_base_dir IS 'Directory the skill loaded from, parsed from "Base directory for this skill:".';
COMMENT ON COLUMN claude.skill_invocations.is_user_skill IS 'True for your own skills in ~/.claude/skills; false for plugin and built-in skills. Null when no body was found.';

CREATE TABLE IF NOT EXISTS claude.pr_links (
  session_id     uuid NOT NULL REFERENCES claude.sessions,
  pr_url         text NOT NULL,
  pr_number      int,
  pr_repository  text,
  first_seen_at  timestamptz,
  PRIMARY KEY (session_id, pr_url)
);
COMMENT ON TABLE claude.pr_links IS 'Merge requests / pull requests a session opened or referenced (pr-link lines).';

-- ---------------------------------------------------------------- views
CREATE OR REPLACE VIEW claude.v_conversation AS
SELECT m.session_id, m.occurred_at, m.kind, m.text, m.model, t.kind AS transcript_kind, t.agent_id, m.event_id
FROM claude.messages m JOIN claude.transcripts t USING (transcript_id)
WHERE m.kind IN ('prompt','slash_command','assistant_text') AND NOT m.is_inherited
ORDER BY m.session_id, m.occurred_at, m.event_id;
COMMENT ON VIEW claude.v_conversation IS 'The readable chat: what you typed and what Claude replied, without tool traffic, thinking or copied fork history.';

CREATE OR REPLACE VIEW claude.v_session_summary AS
SELECT s.session_id, p.dir_name AS project, coalesce(s.custom_title, s.ai_title) AS title,
       s.started_at, s.ended_at, s.ended_at - s.started_at AS duration, s.cost_usd,
       (SELECT count(*) FROM claude.messages m WHERE m.session_id = s.session_id AND m.kind IN ('prompt','slash_command') AND NOT m.is_inherited) AS human_messages,
       (SELECT count(*) FROM claude.messages m WHERE m.session_id = s.session_id AND m.kind = 'assistant_text' AND NOT m.is_inherited) AS assistant_texts,
       (SELECT count(*) FROM claude.tool_calls c WHERE c.session_id = s.session_id AND NOT c.is_inherited) AS tool_calls,
       (SELECT count(*) FROM claude.transcripts t WHERE t.session_id = s.session_id AND t.kind = 'subagent') AS subagents,
       (SELECT sum(r.output_tokens) FROM claude.api_responses r WHERE r.first_seen_session_id = s.session_id) AS output_tokens,
       s.forked_from_session_id
FROM claude.sessions s JOIN claude.projects p USING (project_id);
COMMENT ON VIEW claude.v_session_summary IS 'One row per session with counts that exclude history copied from a forked parent.';

CREATE OR REPLACE VIEW claude.v_tool_usage AS
SELECT c.tool_name, t.kind, t.mcp_server, count(*) AS calls,
       count(*) FILTER (WHERE c.status = 'error') AS errors,
       count(*) FILTER (WHERE c.status = 'pending') AS no_result,
       percentile_cont(0.5) WITHIN GROUP (ORDER BY extract(epoch FROM c.returned_at - c.called_at)) AS p50_seconds
FROM claude.tool_calls c JOIN claude.tools t USING (tool_name)
WHERE NOT c.is_inherited
GROUP BY 1, 2, 3;
COMMENT ON VIEW claude.v_tool_usage IS 'Calls, errors and median latency per tool.';

CREATE OR REPLACE VIEW claude.v_attachments AS
SELECT e.event_id, t.session_id, e.occurred_at, e.subtype AS attachment_type, e.raw -> 'attachment' AS attachment
FROM claude.events e JOIN claude.transcripts t USING (transcript_id)
WHERE e.type = 'attachment';
COMMENT ON VIEW claude.v_attachments IS 'Hook output, reminders, skill listings and other context Claude Code attached to a turn.';

-- ---------------------------------------------------------------- analysis ("meta Claude")
-- Pass 1 reads one conversation and records skill findings + repeatable workflows.
-- Pass 2 (synthesis) reads every workflow and finding and proposes new skills and skill updates.
DO $$
DECLARE e record;
BEGIN
  FOR e IN SELECT * FROM (VALUES
    ('analysis_kind',    ARRAY['session','synthesis','rebuild']),
    ('analysis_status',  ARRAY['running','success','failed']),
    ('finding_kind',     ARRAY['manual_follow_up','correction','skill_failure','missing_instruction','outdated_instruction','other']),
    ('confidence_level', ARRAY['low','medium','high']),
    ('review_status',    ARRAY['open','accepted','dismissed','superseded','applied']),
    ('proposal_kind',    ARRAY['new_skill','skill_update'])
  ) AS t(name, vals) LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_type t JOIN pg_namespace n ON n.oid = t.typnamespace WHERE n.nspname = 'claude' AND t.typname = e.name) THEN
      EXECUTE format('CREATE TYPE claude.%I AS ENUM (%s)', e.name, (SELECT string_agg(quote_literal(v), ',') FROM unnest(e.vals) v));
    END IF;
  END LOOP;
END $$;
SELECT claude.sync_enum('claude.analysis_kind', ARRAY['session','synthesis','rebuild','tool']);
SELECT claude.sync_enum('claude.review_status', ARRAY['open','accepted','dismissed','superseded','applied']);
COMMENT ON TYPE claude.finding_kind IS 'manual_follow_up = after the skill finished, the user had to ask for or do a step the skill could have done; correction = the user corrected what the skill did; skill_failure = a step failed because of the skill''s instructions; missing_instruction / outdated_instruction = SKILL.md lacks or contradicts what was needed.';
COMMENT ON TYPE claude.review_status IS 'open = waiting for you; accepted / dismissed = your decision; superseded = replaced by a newer analysis; applied = written to the skill''s SKILL.md from Hindsight.';

CREATE TABLE IF NOT EXISTS claude.analysis_runs (
  run_id          bigserial PRIMARY KEY,
  kind            claude.analysis_kind NOT NULL,
  status          claude.analysis_status NOT NULL DEFAULT 'running',
  model           text NOT NULL,
  started_at      timestamptz NOT NULL DEFAULT now(),
  finished_at     timestamptz,
  sessions_done   int NOT NULL DEFAULT 0,
  sessions_failed int NOT NULL DEFAULT 0,
  cost_usd        numeric(10,4) NOT NULL DEFAULT 0,
  error           text
);
COMMENT ON TABLE claude.analysis_runs IS 'One row per analyser run (pass 1 over conversations, or pass 2 synthesis). cost_usd is what Claude Code reports for the headless calls.';

CREATE TABLE IF NOT EXISTS claude.session_analyses (
  session_id   uuid PRIMARY KEY REFERENCES claude.sessions ON DELETE CASCADE,
  run_id       bigint NOT NULL REFERENCES claude.analysis_runs,
  model        text NOT NULL,
  summary      text,
  workflows    jsonb NOT NULL DEFAULT '[]',
  input_chars  int,
  cost_usd     numeric(10,4),
  duration_ms  int,
  analyzed_at  timestamptz NOT NULL DEFAULT now(),
  raw          jsonb
);
COMMENT ON TABLE claude.session_analyses IS 'Latest pass-1 result per conversation. workflows = repeatable procedures seen in it, the input to skill proposals.';

CREATE TABLE IF NOT EXISTS claude.skill_findings (
  finding_id          bigserial PRIMARY KEY,
  session_id          uuid NOT NULL REFERENCES claude.sessions ON DELETE CASCADE,
  run_id              bigint NOT NULL REFERENCES claude.analysis_runs,
  skill_name          text NOT NULL,
  skill_invocation_id bigint REFERENCES claude.skill_invocations ON DELETE SET NULL,
  kind                claude.finding_kind NOT NULL,
  title               text NOT NULL,
  detail              text,
  suggested_change    text,
  evidence_event_id   bigint REFERENCES claude.messages ON DELETE SET NULL,
  evidence_quote      text,
  confidence          claude.confidence_level NOT NULL,
  status              claude.review_status NOT NULL DEFAULT 'open',
  created_at          timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS skill_findings_skill_idx ON claude.skill_findings (skill_name, status);
COMMENT ON TABLE claude.skill_findings IS 'Something a skill should do differently, found in one conversation. evidence_event_id is the message that shows it.';

CREATE TABLE IF NOT EXISTS claude.skill_proposals (
  proposal_id       bigserial PRIMARY KEY,
  run_id            bigint NOT NULL REFERENCES claude.analysis_runs,
  kind              claude.proposal_kind NOT NULL,
  name              text NOT NULL,
  title             text NOT NULL,
  description       text,
  rationale         text,
  draft             text,
  occurrence_count  int NOT NULL DEFAULT 0,
  evidence          jsonb NOT NULL DEFAULT '[]',
  finding_ids       bigint[] NOT NULL DEFAULT '{}',
  confidence        claude.confidence_level NOT NULL,
  status            claude.review_status NOT NULL DEFAULT 'open',
  created_at        timestamptz NOT NULL DEFAULT now()
);
COMMENT ON TABLE claude.skill_proposals IS 'Pass-2 output. new_skill: a repeated workflow no skill covers, with a draft SKILL.md. skill_update: findings for one existing skill merged into concrete edits. name = the new skill name, or the skill to change.';
COMMENT ON COLUMN claude.skill_proposals.evidence IS 'Conversations that back the proposal: [{session_id, note}].';
ALTER TABLE claude.skill_proposals
  ADD COLUMN IF NOT EXISTS rebuilt_skill_md  text,
  ADD COLUMN IF NOT EXISTS rebuilt_base_sha  text,
  ADD COLUMN IF NOT EXISTS rebuilt_base_md   text,
  ADD COLUMN IF NOT EXISTS rebuilt_summary   text,
  ADD COLUMN IF NOT EXISTS rebuilt_at        timestamptz,
  ADD COLUMN IF NOT EXISTS previous_skill_md text,
  ADD COLUMN IF NOT EXISTS applied_path      text,
  ADD COLUMN IF NOT EXISTS applied_at        timestamptz;
COMMENT ON COLUMN claude.skill_proposals.rebuilt_skill_md IS 'Full SKILL.md with the proposal applied. skill_update: written by a rebuild call from the file on disk; new_skill: the draft.';
COMMENT ON COLUMN claude.skill_proposals.rebuilt_base_sha IS 'sha256 of the SKILL.md the rebuild started from. Apply refuses if the file changed since.';
COMMENT ON COLUMN claude.skill_proposals.rebuilt_base_md IS 'The SKILL.md the rebuild started from, so the diff shows exactly what the proposal changes.';
COMMENT ON COLUMN claude.skill_proposals.previous_skill_md IS 'SKILL.md as it was before Apply (null for a new skill). Undo writes it back.';
COMMENT ON COLUMN claude.skill_proposals.applied_path IS 'Real path written on Apply (symlinks resolved).';

CREATE TABLE IF NOT EXISTS claude.analysis_calls (
  call_id                      bigserial PRIMARY KEY,
  run_id                       bigint NOT NULL REFERENCES claude.analysis_runs ON DELETE CASCADE,
  session_id                   uuid REFERENCES claude.sessions ON DELETE SET NULL,
  kind                         claude.analysis_kind NOT NULL,
  status                       claude.analysis_status NOT NULL DEFAULT 'running',
  model                        text NOT NULL,
  started_at                   timestamptz NOT NULL DEFAULT now(),
  finished_at                  timestamptz,
  prompt_chars                 int,
  input_tokens                 int,
  cache_creation_input_tokens  int,
  cache_read_input_tokens      int,
  output_tokens                int,
  thinking_tokens              int,
  cost_usd                     numeric(10,4),
  duration_ms                  int,
  api_duration_ms              int,
  findings                     int,
  workflows                    int,
  proposals                    int,
  error                        text
);
CREATE INDEX IF NOT EXISTS analysis_calls_run_idx ON claude.analysis_calls (run_id);
COMMENT ON TABLE claude.analysis_calls IS 'One row per headless claude -p call the analyser made: one per conversation in pass 1, one per synthesis. Token counts come from the CLI''s usage report; null on calls logged before token tracking existed.';
COMMENT ON COLUMN claude.analysis_calls.input_tokens IS 'Uncached input tokens. Total input = input + cache_creation + cache_read.';
COMMENT ON COLUMN claude.analysis_calls.thinking_tokens IS 'Part of output_tokens spent on thinking.';
ALTER TABLE claude.analysis_calls ADD COLUMN IF NOT EXISTS streamed_chars int;
ALTER TABLE claude.analysis_calls ADD COLUMN IF NOT EXISTS thinking_chars int;
ALTER TABLE claude.analysis_calls ADD COLUMN IF NOT EXISTS progress_at timestamptz;
COMMENT ON COLUMN claude.analysis_calls.streamed_chars IS 'Characters of answer streamed so far, updated every few seconds while the call runs (live progress on the run page).';
COMMENT ON COLUMN claude.analysis_calls.thinking_chars IS 'Characters of thinking streamed so far, live like streamed_chars.';
ALTER TABLE claude.analysis_runs ADD COLUMN IF NOT EXISTS sessions_total int;
COMMENT ON COLUMN claude.analysis_runs.sessions_total IS 'Conversations queued when the run started, so the run page can show N of M.';

-- Backfill calls made before this table existed (cost and duration were kept, tokens were not).
INSERT INTO claude.analysis_calls (run_id, session_id, kind, status, model, started_at, finished_at, prompt_chars, cost_usd, duration_ms, findings, workflows)
SELECT a.run_id, a.session_id, 'session', 'success', a.model, a.analyzed_at - make_interval(secs => coalesce(a.duration_ms, 0) / 1000.0), a.analyzed_at,
       a.input_chars, a.cost_usd, a.duration_ms,
       (SELECT count(*) FROM claude.skill_findings f WHERE f.session_id = a.session_id AND f.run_id = a.run_id),
       jsonb_array_length(a.workflows)
FROM claude.session_analyses a
WHERE NOT EXISTS (SELECT 1 FROM claude.analysis_calls c WHERE c.run_id = a.run_id AND c.session_id = a.session_id);
INSERT INTO claude.analysis_calls (run_id, kind, status, model, started_at, finished_at, cost_usd, proposals)
SELECT r.run_id, 'synthesis', r.status, r.model, r.started_at, r.finished_at, r.cost_usd,
       (SELECT count(*) FROM claude.skill_proposals p WHERE p.run_id = r.run_id)
FROM claude.analysis_runs r
WHERE r.kind = 'synthesis' AND NOT EXISTS (SELECT 1 FROM claude.analysis_calls c WHERE c.run_id = r.run_id);

-- ---------------------------------------------------------------- plan rate limits
-- Claude Code's headless stream reports the plan's usage windows on every call (rate_limit_event).
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type t JOIN pg_namespace n ON n.oid = t.typnamespace WHERE n.nspname = 'claude' AND t.typname = 'rate_limit_source') THEN
    CREATE TYPE claude.rate_limit_source AS ENUM ('analysis', 'probe');
  END IF;
END $$;
COMMENT ON TYPE claude.rate_limit_source IS 'analysis = read for free from an analyser call; probe = a tiny call made only to read the limits (Check now).';

CREATE TABLE IF NOT EXISTS claude.rate_limit_snapshots (
  snapshot_id            bigserial PRIMARY KEY,
  captured_at            timestamptz NOT NULL DEFAULT now(),
  source                 claude.rate_limit_source NOT NULL,
  five_hour_utilization  numeric(5,4),
  five_hour_resets_at    timestamptz,
  five_hour_status       text,
  seven_day_utilization  numeric(5,4),
  seven_day_resets_at    timestamptz,
  seven_day_status       text,
  status                 text,
  overage_status         text,
  raw                    jsonb NOT NULL
);
CREATE INDEX IF NOT EXISTS rate_limit_snapshots_time_idx ON claude.rate_limit_snapshots (captured_at DESC);
COMMENT ON TABLE claude.rate_limit_snapshots IS 'Plan usage as Claude Code reported it at a point in time. Utilization is account-wide (interactive sessions count too), 0 to 1. A window resets at *_resets_at; the 5-hour window started 5 hours before that.';

-- ---------------------------------------------------------------- read-path indexes (UI)
-- Timeline joins tool calls by their call event; the session summary view sums tokens and counts subagents per session.
CREATE INDEX IF NOT EXISTS tool_calls_call_event_idx ON claude.tool_calls (call_event_id);
CREATE INDEX IF NOT EXISTS api_responses_session_idx ON claude.api_responses (first_seen_session_id);
CREATE INDEX IF NOT EXISTS transcripts_session_idx ON claude.transcripts (session_id, kind);
CREATE INDEX IF NOT EXISTS messages_session_kind_idx ON claude.messages (session_id, kind) WHERE NOT is_inherited;

-- Conversations Claude's safeguards already refused: mark them blocked (once) so batch runs skip them.
UPDATE claude.sessions s SET analysis_blocked = coalesce(substring(c.error from 'Details: `\[([a-z_-]+)\]`'), 'safeguards'),
       is_analyzed = true, analyzed_at = coalesce(s.analyzed_at, c.finished_at)
FROM (SELECT DISTINCT ON (session_id) session_id, error, finished_at, status FROM claude.analysis_calls
      WHERE kind = 'session' AND session_id IS NOT NULL ORDER BY session_id, call_id DESC) c
WHERE c.session_id = s.session_id AND c.status = 'failed' AND c.error ~* 'safeguards flagged|usage polic'
  AND s.analysis_blocked IS NULL;

-- ---------------------------------------------------------------- tool proposals
-- From the Tools page: Claude reads every call in one Bash pattern and designs a script or skill that covers them.
CREATE TABLE IF NOT EXISTS claude.tool_proposals (
  proposal_id   bigserial PRIMARY KEY,
  run_id        bigint REFERENCES claude.analysis_runs ON DELETE SET NULL,
  pattern       text NOT NULL,
  calls_seen    int NOT NULL,
  calls_sent    int NOT NULL,
  name          text NOT NULL,
  kind          text NOT NULL,
  summary       text NOT NULL,
  spec          jsonb NOT NULL,
  status        claude.review_status NOT NULL DEFAULT 'open',
  cost_usd      numeric(10,4),
  created_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS tool_proposals_pattern_idx ON claude.tool_proposals (pattern, created_at DESC);
COMMENT ON TABLE claude.tool_proposals IS 'A designed tool (script, skill, or skill with a script) for one Bash pattern from the Tools page. spec holds the interface, call mapping, failure handling and draft files.';
COMMENT ON COLUMN claude.tool_proposals.pattern IS 'The Bash pattern from lib/tool-signature.ts, e.g. "glab api".';
ALTER TABLE claude.analysis_runs ADD COLUMN IF NOT EXISTS subject text;
COMMENT ON COLUMN claude.analysis_runs.subject IS 'What a single-subject run is about: the Bash pattern for kind tool.';

-- ---------------------------------------------------------------- stopping a run
SELECT claude.sync_enum('claude.analysis_status', ARRAY['running','success','failed','stopped']);
ALTER TABLE claude.analysis_runs ADD COLUMN IF NOT EXISTS stop_at timestamptz;
ALTER TABLE claude.analysis_runs ADD COLUMN IF NOT EXISTS stop_reason text;
COMMENT ON COLUMN claude.analysis_runs.stop_at IS 'When the run must stop: now() for Stop now, or the 5-hour window reset so analysis only uses what is left of the current window. The analyser starts nothing new 2 minutes before and kills running calls 30 s before.';
COMMENT ON COLUMN claude.analysis_runs.stop_reason IS 'Why a stopped run stopped, shown on the run page.';

-- ---------------------------------------------------------------- settings (Hindsight's Settings page)
CREATE TABLE IF NOT EXISTS claude.settings (
  key        text PRIMARY KEY,
  value      jsonb NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);
COMMENT ON TABLE claude.settings IS 'Settings from the Hindsight Settings page. key ''app'' holds one JSON object (see lib/settings-schema.ts); missing fields use the defaults there. Read by the app, the analyser and db/install-nightly.sh (nightly time).';

CREATE TABLE IF NOT EXISTS claude.backtests (
  backtest_id   bigserial PRIMARY KEY,
  proposal_id   bigint NOT NULL REFERENCES claude.skill_proposals ON DELETE CASCADE,
  status        text NOT NULL DEFAULT 'running',
  runs          int NOT NULL,
  cases_total   int,
  cases_done    int NOT NULL DEFAULT 0,
  skipped       jsonb NOT NULL DEFAULT '[]',
  estimate_usd  numeric(10,4),
  cost_usd      numeric(10,4) NOT NULL DEFAULT 0,
  pid           int,
  error         text,
  started_at    timestamptz NOT NULL DEFAULT now(),
  finished_at   timestamptz
);
CREATE INDEX IF NOT EXISTS backtests_proposal_idx ON claude.backtests (proposal_id, backtest_id DESC);
COMMENT ON TABLE claude.backtests IS 'A replay of a skill_update proposal against its findings (scripts/backtest.ts). status: running, done, failed.';

CREATE TABLE IF NOT EXISTS claude.backtest_cases (
  backtest_id    bigint NOT NULL REFERENCES claude.backtests ON DELETE CASCADE,
  finding_id     bigint NOT NULL REFERENCES claude.skill_findings ON DELETE CASCADE,
  session_id     uuid NOT NULL,
  cut_line       int NOT NULL,
  cut_event_id   bigint,
  cut_kind       text NOT NULL,
  prompt         text,
  original       jsonb NOT NULL,
  control        jsonb NOT NULL,
  candidate      jsonb NOT NULL,
  verdict        text,
  regression     boolean,
  reason         text,
  error          text,
  cost_usd       numeric(10,4),
  PRIMARY KEY (backtest_id, finding_id)
);
COMMENT ON TABLE claude.backtest_cases IS 'One finding replayed from cut_line (cut_kind: skill_load, prompt or tool_result): original = what Claude did after the cut; control / candidate = replies with the current and proposed SKILL.md ([{steps, cost, error}] per run); verdict fixed | not_fixed | unclear.';

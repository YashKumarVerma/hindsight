# Backtesting a skill change (plan)

Run a proposed SKILL.md against past conversations and see whether the finding goes away, without any tool actually running.

## Approach

Fork the conversation at the point the skill was loaded, put the proposed SKILL.md text in place of the old, and let real Claude Code write the next turns. A `PreToolUse` hook denies every tool call, so nothing runs, and logs what Claude tried to do.

Use the real `claude` CLI, not the transcript pasted into a prompt: Claude then sees the same tools, system prompt and message structure. `--disallowedTools` is not used, because removing tools changes what Claude does; they stay visible and only their execution is blocked.

## What we already have

- `claude.events.raw`: every JSONL line untouched, enough to rebuild a cut-off session file.
- `skill_invocations.skill_body_event_id`: the message holding the skill's text.
- `skill_findings.evidence_event_id`, `evidence_quote`, `detail`: what went wrong, which becomes the test case.
- `skill_proposals`: the candidate SKILL.md.

## One replay

1. **Cut.** Walk `parent_event_id` from the skill message back to the root of the main transcript. This drops rewound branches and sidechains. The cut ends where the skill text is delivered.
2. **Swap.** Replace the skill text in that message with the proposed version, give the session a new ID, and write it to a temporary folder under `~/.claude/projects`.
3. **Run.** `claude -p --resume <fork> --output-format stream-json --max-turns N` from an empty temporary working folder.
   - Settings come from `--settings`, with no user hooks or plugins.
   - `--strict-mcp-config` with no servers, so no MCP tools load.
4. **Intercept.** A `PreToolUse` hook matching `*` (Agent, Skill and MCP included) denies the call and logs the tool name and input.
5. **Replay until divergence.** If a replayed call matches the original (same tool, same normalised input), feed back the recorded result and continue. At the first different call, stop; that call is what gets compared.
6. **Clean up.** Delete the fork and anything `--resume` wrote.

## Safety

- **Three layers.** The deny-all hook; `-p` mode refusing tools that need permission (nobody is there to approve); and an empty working folder with no MCP servers.
- **Skills on disk.** `~/.claude/skills` is never touched, because the new text lives only in the forked transcript.

## Measuring

- **Control.** Every replay runs twice: once with the old skill text and once with the new. Comparing against the historical transcript would also measure model drift and system prompt changes.
- **Repeats.** Three runs of each, because single runs vary too much.
- **Judge.** One `claude -p` call (no tools) gets the finding plus both sets of runs and returns:
  - `fixed / not fixed / unclear`
  - `regression: yes/no`
  - one quoted line as evidence
- **Rule checks.** Where a finding names a specific call ("ran X before Y"), check the logged calls directly instead.
- **Regressions.** Also replay 2 or 3 conversations where the skill worked and that have no findings. A fix that breaks normal use should show up here.

## Cost

Each run resends the conversation up to the cut. At the analyser's rate of about $0.004 per 1,000 characters, a 200,000-character conversation costs about $0.80 per run. One finding (6 runs plus a judge call) is about $5, less with prompt caching across repeats. `--dry-run` prints the estimate first; nothing runs without asking.

## Build order

1. **Spike** on a throwaway session, a few cents. Answer four questions first:
   - Does `--resume` accept a hand-built JSONL?
   - Can a `-p` resume continue from a trailing tool_result without a new user prompt, or must the cut go one turn earlier and resend that prompt?
   - Does the deny hook receive the full `tool_input`?
   - Does `--settings` isolation keep user hooks from firing?
2. **`scripts/backtest.ts <proposal_id> [--finding id] [--runs 3] [--dry-run]`**, writing to a `claude.backtests` table: proposal, finding, session, variant, run, tool calls (jsonb), final text, verdict, cost.
3. **UI.** A Backtest button on the proposal page that shows the estimate first, then per finding: fixed / not fixed / regressed, with the first different call shown for control and candidate side by side.

## Limits

- **Only the first divergent step is reliable.** After it there is no real tool result; faking results with a model would make the test unreliable. Most skill findings (asked instead of acting, wrong command, skipped check) show up at that step.
- **Claude-invoked skills.** When Claude called the skill itself, the swap applies after it chose to use it. This tests the skill's content, not when Claude decides to use it; changes to the description need a separate test.

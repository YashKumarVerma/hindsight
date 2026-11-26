// Groups Bash commands and tool errors into patterns, so repeated work shows up as one row.
// Pure functions (no imports) so scripts/check-tool-signature.ts can run them with plain node.

// Steps that set up the real command rather than being it.
const SETUP = new Set(["cd", "source", ".", "sleep", "echo", "export", "set", "true", "false", "mkdir", "unset", "printf", "wait", "trap", "local", "pushd", "popd"])
// Filters at the end of a pipe say nothing about what the command was for.
const FILTERS = new Set(["head", "tail", "grep", "sed", "awk", "sort", "uniq", "wc", "cut", "tr", "jq", "xargs", "tee", "cat", "less", "column", "rg"])
// Programs whose first argument is a subcommand worth keeping.
const SUBCOMMAND = new Set(["git", "kubectl", "glab", "gh", "docker", "npm", "npx", "pnpm", "yarn", "go", "cargo", "slashdocs", "brew", "launchctl", "aws", "gcloud", "terraform", "helm", "just", "make", "uv", "pip", "pip3", "bun", "deno", "tsh", "redis-cli", "claude"])

// Flags that take a value, so the value isn't mistaken for a subcommand.
const VALUE_FLAGS = new Set(["-n", "--namespace", "-C", "-R", "--repo", "-o", "--output", "-c", "--context", "-p", "--profile", "--region", "-f", "-l", "--kubeconfig", "-H", "-X", "-d", "-u", "-e", "-w", "-h", "-U", "-F"])

// Split on && || ; | outside quotes and $( ). Good enough for one-line shell, not a parser.
function segments(raw: string): string[] {
  // Heredoc bodies and backslash line breaks are part of one command, not new ones.
  const cmd = raw.replace(/\\\n/g, " ").replace(/<<-?\s*(['"]?)(\w+)\1([^\n]*)\n[\s\S]*?\n\s*\2(?=\s|$)/g, "<<HEREDOC$3")
  const out: string[] = []
  let cur = "", quote: string | null = null, depth = 0
  for (let i = 0; i < cmd.length; i++) {
    const c = cmd[i], two = cmd.slice(i, i + 2)
    if (quote) { if (c === quote && cmd[i - 1] !== "\\") quote = null; cur += c; continue }
    if (c === "'" || c === '"') { quote = c; cur += c; continue }
    if (two === "$(") { depth++; cur += two; i++; continue }
    if (c === ")" && depth) { depth--; cur += c; continue }
    if (!depth && (two === "&&" || two === "||")) { out.push(cur); cur = ""; i++; continue }
    if (!depth && (c === ";" || c === "|" || c === "\n")) { out.push(cur); cur = ""; continue }
    cur += c
  }
  out.push(cur)
  return out.map((s) => s.trim()).filter(Boolean)
}

// Shell words, keeping quoted parts glued to their neighbours (CH="/Applications/Google Chrome.app" is one word).
// An assignment whose value is a command substitution (id=$(glab api …)) yields the inner command.
function words(seg: string) {
  const raw = seg.match(/(?:[^\s'"]+|'[^']*'|"[^"]*")+/g) ?? []
  const out: string[] = []
  for (const w of raw) {
    if (!out.length && /^(do|then|else|while|until|if|elif|\{|\(|!)$/.test(w)) continue // "do glab mr view" in a loop, "until x=$(glab api …)"
    const sub = w.match(/^[A-Za-z_]\w*=["']?\$\((.*)$/)
    if (sub) { if (!out.length && sub[1]) out.push(sub[1]); continue }
    if (!out.length && /^[A-Za-z_]\w*=/.test(w)) continue
    out.push(w)
  }
  return out
}

const base = (p: string) => p.replace(/^["']|["']$/g, "").split("/").pop() ?? p

function signatureOf(seg: string, vars: Map<string, string> = new Map()): string | null {
  const w = words(seg)
  // "$P sql …" after P=/path/run.sh: name the script, not the variable.
  if (/^["']?\$\{?\w+\}?["']?$/.test(w[0] ?? "")) { const v = vars.get(w[0].replace(/[${}"']/g, "")); if (v) w[0] = v }
  let prog = w[0]
  if (!prog) return null
  if (["sudo", "time", "nice", "timeout", "env", "command", "exec", "nohup"].includes(prog)) { w.shift(); if (prog === "timeout") w.shift(); prog = w[0]; if (!prog) return null }
  if (/^(for|while|if|do|done|then|fi|else|case|esac|\{|\}|\[|\[\[)$/.test(prog)) return null
  prog = base(prog)
  if (SETUP.has(prog)) return null
  const args: string[] = []
  for (let i = 1; i < w.length; i++) {
    if (!w[i].startsWith("-")) args.push(w[i])
    else if (VALUE_FLAGS.has(w[i])) i++ // "-n prod": the namespace isn't a subcommand
  }
  if (prog === "curl") {
    const url = w.find((a) => /https?:\/\//.test(a))?.replace(/^["']|["']$/g, "")
    const m = url?.match(/https?:\/\/([^/:?"']+)(?::\d+)?(\/[^/?"']*)?/)
    if (!m) return "curl"
    const host = m[1].replace(/^\$\{?(\w+)\}?$/, "$$$1")
    return `curl ${host}${m[2] && !/^\/\$/.test(m[2]) ? m[2] : ""}`
  }
  if (["python", "python3", "node", "bash", "sh", "zsh", "ruby", "tsx", "ts-node"].includes(prog)) {
    if (seg.includes("<<")) return `${prog} (inline script)`
    if (w.includes("-c") || w.includes("-e")) return `${prog} -c`
    const script = args[0]
    return script ? `${prog} ${base(script)}` : prog
  }
  // Jump-host CLIs ("<cli> connect <host> '<remote cmd>'", "ssh <host> …"): the host is what repeats.
  if (args[0] === "connect" && args[1]) return `${prog} connect ${args[1].replace(/^["']|["']$/g, "")}`
  if (prog === "ssh" && args[0]) return `ssh ${args[0].replace(/^.*@/, "")}`
  if (/\.(sh|py|mjs|ts)$/.test(prog)) return base(prog)
  if (prog === "npx" || prog === "bunx") return args[0] ? `${prog} ${args[0].replace(/@[\d^~][^/]*$/, "")}` : prog
  if (SUBCOMMAND.has(prog) && args[0] && /^[a-z][\w:-]*$/i.test(args[0])) {
    const sub = args[0]
    // Two levels where the second is also a verb: "kubectl get pods", "glab mr view", "slashdocs docs push".
    if (["kubectl", "glab", "gh", "slashdocs", "aws", "docker"].includes(prog) && args[1] && /^[a-z][\w-]*$/.test(args[1]) && args[1].length < 20) return `${prog} ${sub} ${args[1]}`
    return `${prog} ${sub}`
  }
  return prog
}

// Bash steps the built-in tools already cover (Grep, Glob, Read). Worth knowing: these cost permission prompts and tokens.
export const BUILTIN_OVERLAP: Record<string, string> = { grep: "Grep", rg: "Grep", "git grep": "Grep", find: "Glob", ls: "Glob", cat: "Read", head: "Read", tail: "Read", sed: "Read / Edit" }

// The command's main step: the first segment that isn't setup or a filter. Falls back to a filter (a bare grep is still a grep).
// Variables assigned to plain values earlier in the command (P=/x/run.sh), for "$P …" steps.
function assignments(segs: string[]) {
  const vars = new Map<string, string>()
  for (const seg of segs) for (const m of seg.matchAll(/(?:^|\s)([A-Za-z_]\w*)=(?!["']?\$\()(?:"([^"]*)"|'([^']*)'|([^\s;]+))/g)) vars.set(m[1], m[2] ?? m[3] ?? m[4])
  return vars
}

export function bashSignature(cmd: string): string {
  const segs = segments(cmd)
  const vars = assignments(segs)
  const sigs = segs.map((s) => signatureOf(s, vars)).filter((s): s is string => !!s)
  return sigs.find((s) => !FILTERS.has(s.split(" ")[0])) ?? sigs[0] ?? "(setup only)"
}

// Every main step in the command, for "what do sessions chain together".
export function bashSteps(cmd: string): string[] {
  const segs = segments(cmd)
  const vars = assignments(segs)
  return segs.map((s) => signatureOf(s, vars)).filter((s): s is string => !!s && !FILTERS.has(s.split(" ")[0]))
}

// A tool error reduced to a stable shape: harness refusals by kind, else the first meaningful line with paths, numbers and quotes masked.
export function errorSignature(text: string | null): string {
  const t = (text ?? "").trim()
  if (!t) return "(empty error)"
  if (/doesn't want to proceed|tool use was rejected/i.test(t)) return "You rejected the tool call"
  if (/denied by the Claude Code auto mode classifier/i.test(t)) return "Auto mode classifier blocked it"
  if (/Permission for this action (has been|was) denied/i.test(t)) return "Permission denied by settings"
  if (/File has not been read yet|must Read the file|read it first/i.test(t)) return "Edit before Read"
  if (/String to replace not found|old_string.*not found/i.test(t)) return "Edit: old_string not found"
  if (/Found \d+ matches of the string to replace/i.test(t)) return "Edit: old_string not unique"
  if (/File has been modified since read|modified since/i.test(t)) return "Edit: file changed since read"
  if (/no matches found:/.test(t)) return "zsh: glob matched nothing (no matches found)"
  if (/command not found/.test(t)) return `command not found: ${t.match(/command not found:?\s*([\w.-]+)/)?.[1] ?? t.match(/([\w.-]+): command not found/)?.[1] ?? "?"}`
  if (/timed out|timeout/i.test(t) && t.length < 300) return "Timed out"
  const lines = t.replace(/^Exit code \d+\s*/, "").split("\n").map((l) => l.trim()).filter((l) => l && !/^\[notice\]|^warning:|^npm warn/i.test(l))
  const line = lines.find((l) => /error|fail|denied|not found|no such|invalid|refused|cannot|can't|unable|fatal|panic|exception/i.test(l)) ?? lines[0] ?? t
  const code = t.match(/^Exit code (\d+)/)?.[1]
  const masked = line
    .replace(/(\/[\w.@+-]+)+\/?/g, "<path>")
    .replace(/https?:\/\/\S+/g, "<url>")
    .replace(/"[^"]{0,200}"|'[^']{0,200}'|`[^`]{0,200}`/g, "<…>")
    .replace(/\b[0-9a-f]{7,}\b/gi, "<id>")
    .replace(/\d+(\.\d+)*/g, "N")
    .replace(/\s+/g, " ")
    .slice(0, 140)
  return code && code !== "1" ? `${masked} (exit ${code})` : masked
}

// Which calls of a pattern go to Claude when designing a tool: every failure (up to 15), then the newest successes,
// at most 4 per conversation so one long session doesn't dominate. Shared by the analyser and the page's cost estimate.
export function sampleForTool<T extends { session_id: string; is_error: boolean | null }>(newestFirst: T[], max = 40): T[] {
  const perSession = new Map<string, number>()
  const take = (c: T) => { const n = perSession.get(c.session_id) ?? 0; if (n >= 4) return false; perSession.set(c.session_id, n + 1); return true }
  const sample = newestFirst.filter((c) => c.is_error).filter(take).slice(0, 15)
  for (const c of newestFirst) { if (sample.length >= max) break; if (!c.is_error && take(c)) sample.push(c) }
  return sample
}

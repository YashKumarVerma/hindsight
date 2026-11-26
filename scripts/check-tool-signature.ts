// node scripts/check-tool-signature.ts — fails loudly if command or error grouping regresses.
import assert from "node:assert/strict"
import { bashSignature, errorSignature } from "../lib/tool-signature.ts"

const cases: [string, string][] = [
  ["cd /repo && git push -q origin main", "git push"],
  ["git log --oneline -3 | head", "git log"],
  [`source ~/.zshrc 2>/dev/null; curl -s -H "PRIVATE-TOKEN: $T" "https://gitlab.example.com/api/v4/projects"`, "curl gitlab.example.com/api"],
  [`jump connect bastion-1 "kubectl -n dev get pods"`, "jump connect bastion-1"],
  ["kubectl -n x get pods -o wide", "kubectl get pods"],
  ["PGPASSWORD=postgres psql -h 127.0.0.1 -c 'select 1'", "psql"],
  ["python3 <<'PY'\nprint(1)\nPY", "python3 (inline script)"],
  ["bash ~/.claude/skills/task-board/tb.sh track x", "bash tb.sh"],
  ["grep -rn foo src | head -5", "grep"],
  ["sleep 8 && cat /tmp/x.log", "cat"],
  ["npx tsc --noEmit -p . && npx eslint app", "npx tsc"],
  ["slashdocs docs push d1 f.html --summary x", "slashdocs docs push"],
  ["for t in 1 2; do glab mr view 12; done", "glab mr view"],
  ["S=/tmp/x; node scripts/ui-check.mjs --out $S /", "node ui-check.mjs"],
  ["cat > /tmp/a.py <<'EOF'\nimport json\napi = 1\nEOF\npython3 /tmp/a.py", "python3 a.py"],
  ["curl \\\n  -s https://api.example.com/v1/x", "curl api.example.com/v1"],
  ["npx -y prettier@3.3.0 --write .", "npx prettier"],
  [`export H=x; id=$(glab api "projects/1/pipelines" | python3 -c "import json"); echo $id`, "glab api"],
  [`CH="/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"; "$CH" --headless`, "Google Chrome"],
  [`P=/Users/me/.claude/skills/ops/run.sh; $P sql db "select 1"`, "run.sh"],
  [`until out=$(glab api "projects/x") && echo ok; do sleep 5; done`, "glab api"],
  [`for t in 1 2; do O=$(jump connect bastion-1 "docker push x" 2>&1); done`, "jump connect bastion-1"],
]
for (const [cmd, want] of cases) assert.equal(bashSignature(cmd), want, cmd)

assert.equal(errorSignature("The user doesn't want to proceed with this tool use. The tool use was rejected"), "You rejected the tool call")
assert.equal(errorSignature("Exit code 1\n(eval):1: no matches found: /x/*"), "zsh: glob matched nothing (no matches found)")
assert.equal(errorSignature("Exit code 2\nls: /a/b: No such file or directory"), "ls: <path>: No such file or directory (exit N)".replace("(exit N)", "(exit 2)"))
assert.equal(errorSignature("Exit code 127\nzsh: command not found: psqll"), "command not found: psqll")
console.log(`ok, ${cases.length + 4} cases`)

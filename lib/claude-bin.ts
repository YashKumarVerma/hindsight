// Where the Claude Code CLI lives. Pure Node, so scripts/*.ts import it under plain node.
import { accessSync, constants } from "node:fs"
import { homedir } from "node:os"
import path from "node:path"

const runnable = (p: string) => {
  try { accessSync(p, constants.X_OK); return true } catch { return false }
}

// CLAUDE_BIN wins; then the native installer's spot, then PATH, then Homebrew and npm's usual folders,
// which a server started outside a login shell may not have on PATH.
export function claudeBin(): string | null {
  if (process.env.CLAUDE_BIN) return runnable(process.env.CLAUDE_BIN) ? process.env.CLAUDE_BIN : null
  const dirs = [path.join(homedir(), ".local/bin"), ...(process.env.PATH ?? "").split(path.delimiter), "/opt/homebrew/bin", "/usr/local/bin", path.join(homedir(), ".claude/local")]
  return dirs.filter(Boolean).map((d) => path.join(d, "claude")).find(runnable) ?? null
}

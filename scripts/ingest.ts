// Copies ~/.claude/projects into Postgres. Safe to rerun; only changed sessions are rebuilt. Run with plain node.
// env: DATABASE_URL, SRC (default ~/.claude/projects), FULL=1 rebuilds every session's derived rows, INGEST_SOURCE manual|cron|ui|auto
import { readdir, readFile, stat } from "node:fs/promises"
import { homedir } from "node:os"
import path from "node:path"
import pg from "pg"
import { DATABASE_URL } from "../lib/db-url.ts"

const SRC = process.env.SRC ?? path.join(homedir(), ".claude", "projects")
const SOURCE = process.env.INGEST_SOURCE ?? "manual"
const FULL = process.env.FULL === "1" ? "1" : "0"
const sqlFile = (name: string) => readFile(path.join(import.meta.dirname, "..", "db", name), "utf8")

async function ensureDatabase() {
  const url = new URL(DATABASE_URL)
  const name = decodeURIComponent(url.pathname.slice(1))
  url.pathname = "/postgres"
  const c = new pg.Client({ connectionString: url.toString() })
  await c.connect()
  try {
    const r = await c.query("SELECT 1 FROM pg_database WHERE datname = $1", [name])
    if (!r.rowCount) await c.query(`CREATE DATABASE "${name.replaceAll('"', '""')}"`)
  } finally {
    await c.end()
  }
}

async function main() {
  await ensureDatabase()
  const db = new pg.Client({ connectionString: DATABASE_URL })
  await db.connect()
  let runId: number | null = null
  try {
    // One run at a time. The lock dies with the connection, so a killed run never blocks the next one.
    const [{ ok }] = (await db.query("SELECT pg_try_advisory_lock(hashtext('hindsight-ingest')) AS ok")).rows
    if (!ok) {
      console.error("Another ingest is already running.")
      process.exitCode = 75
      return
    }
    await db.query(await sqlFile("schema.sql"))
    // Holding the lock means any run still marked running was killed.
    await db.query("UPDATE claude.ingest_runs SET status = 'failed', finished_at = now(), error = 'Interrupted before it finished.' WHERE status = 'running'")
    runId = (await db.query("INSERT INTO claude.ingest_runs (source) VALUES ($1) RETURNING run_id", [SOURCE])).rows[0].run_id
    console.log(`ingest run ${runId} (${SOURCE}) started ${new Date().toISOString()}`)
    await db.query("TRUNCATE claude.stage_lines, claude.stage_files")

    const files = (await readdir(SRC, { recursive: true })).filter((f) => f.endsWith(".jsonl") || f.endsWith(".meta.json"))
    const stats = { path: [] as string[], created: [] as Date[], modified: [] as Date[], size: [] as number[] }
    for (const f of files) {
      const s = await stat(path.join(SRC, f)).catch(() => null)
      if (!s?.isFile()) continue
      const rel = f.split(path.sep).join("/")
      // Whole seconds, as earlier runs stored them; birthtime is 0 where the filesystem doesn't record it.
      const sec = (ms: number) => new Date(Math.floor(ms / 1000) * 1000)
      stats.path.push(rel); stats.created.push(sec(s.birthtimeMs || s.mtimeMs)); stats.modified.push(sec(s.mtimeMs)); stats.size.push(s.size)
      // JSON escapes every newline and NUL inside a line, so splitting on \n in SQL is exact.
      const text = (await readFile(path.join(SRC, f), "utf8")).replaceAll("\0", "").replace(/\n$/, "")
      await db.query(`INSERT INTO claude.stage_lines SELECT $1, n::int, l FROM unnest(string_to_array($2, E'\\n')) WITH ORDINALITY u(l, n)`, [rel, text])
    }
    await db.query("INSERT INTO claude.stage_files SELECT * FROM unnest($1::text[], $2::timestamptz[], $3::timestamptz[], $4::bigint[])",
      [stats.path, stats.created, stats.modified, stats.size])

    // New enum labels must commit before the main transaction uses them, so the part before BEGIN runs on its own.
    const sql = (await sqlFile("ingest.sql")).replaceAll(":run_id", String(runId)).replaceAll(":'full'", `'${FULL}'`)
    const at = sql.indexOf("\nBEGIN;\n")
    await db.query(sql.slice(0, at))
    const results = await db.query(sql.slice(at))
    const last = [results].flat().at(-1)
    console.log(last?.rows[0])
  } catch (e) {
    if (runId) await db.query("UPDATE claude.ingest_runs SET status = 'failed', finished_at = clock_timestamp(), error = $2 WHERE run_id = $1",
      [runId, String((e as Error).message).slice(-4000)]).catch(() => {})
    throw e
  } finally {
    await db.end()
  }
}

await main()

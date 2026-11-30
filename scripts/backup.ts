// Backup and restore of the whole archive, portable between the built-in database and any Postgres. Run with plain node.
//   node scripts/backup.ts backup [--prefix before-restore]   writes ~/.hindsight/backups/<prefix>-<time>.jsonl.gz, prints its name
//   node scripts/backup.ts restore <name>                     replaces everything with that backup (backs up the current data first)
// Format: gzipped JSON lines. A header line, then per table a {"table","columns"} line followed by one to_jsonb row per line.
import { createReadStream, createWriteStream, mkdirSync, renameSync, rmSync, statSync } from "node:fs"
import path from "node:path"
import { createInterface } from "node:readline"
import { once } from "node:events"
import { createGunzip, createGzip } from "node:zlib"
import pg from "pg"
import { BACKUP_DIR, isBackupName, writeJob, type Job } from "../lib/backups.ts"
import { databaseUrl, tryLock } from "../lib/local-db.ts"

type Table = { name: string; columns: string[]; serials: string[] }

// Progress for Settings (lib/backups.ts), written at most 4 times a second. SIGTERM (Cancel) stops at the next batch.
const job: Job = { pid: process.pid, kind: "backup", state: "running", step: "Starting", done: 0, total: 0, bytes: 0, startedAt: new Date().toISOString() }
let reported = 0
function report(patch: Partial<Job>, now = false) {
  Object.assign(job, patch)
  if (!now && Date.now() - reported < 250) return
  reported = Date.now()
  writeJob(job)
}
class Cancelled extends Error {}
let cancelled = false
process.on("SIGTERM", () => { cancelled = true })
const check = () => { if (cancelled) throw new Cancelled("Cancelled.") }

// Every archive table except staging; generated columns are rebuilt, not stored.
async function tables(db: pg.Client): Promise<Table[]> {
  const { rows } = await db.query<{ name: string; columns: string[]; serials: string[] }>(`
    SELECT format('%I.%I', n.nspname, c.relname) AS name,
           array_agg(quote_ident(a.attname) ORDER BY a.attnum) FILTER (WHERE a.attgenerated = '') AS columns,
           array_agg(a.attname::text ORDER BY a.attnum) FILTER (WHERE pg_get_serial_sequence(format('%I.%I', n.nspname, c.relname), a.attname) IS NOT NULL) AS serials
    FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
    JOIN pg_attribute a ON a.attrelid = c.oid AND a.attnum > 0 AND NOT a.attisdropped
    WHERE n.nspname = 'claude' AND c.relkind = 'r' AND c.relpersistence = 'p'
    GROUP BY 1 ORDER BY 1`)
  return rows.map((r) => ({ ...r, serials: r.serials ?? [] }))
}

async function backup(db: pg.Client, prefix: string) {
  mkdirSync(BACKUP_DIR, { recursive: true })
  const name = `${prefix}-${new Date().toISOString().slice(0, 19).replace(/[T:]/g, "-")}.jsonl.gz`
  const file = path.join(BACKUP_DIR, name)
  const gz = createGzip()
  let bytes = 0
  gz.on("data", (c: Buffer) => { bytes += c.length })
  const out = gz.pipe(createWriteStream(`${file}.partial`))
  const write = async (line: string) => { if (!gz.write(line + "\n")) await once(gz, "drain") }
  try {
    // One snapshot, so a sync running meanwhile can't leave half its rows in the backup.
    await db.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY")
    const list = await tables(db)
    const sizes = (await db.query<{ pages: number }>(`SELECT (pg_relation_size(t) / current_setting('block_size')::int)::int AS pages FROM unnest($1::text[]) t`, [list.map((t) => t.name)])).rows.map((r) => r.pages)
    let done = 0
    report({ step: prefix === "before-restore" ? "Saving the current data first" : "Backing up", done: 0, total: sizes.reduce((a, b) => a + b, 0), bytes: 0 }, true)
    await write(JSON.stringify({ hindsight_backup: 1, created_at: new Date().toISOString(), tables: list.map((t) => t.name) }))
    for (const [i, t] of list.entries()) {
      await write(JSON.stringify({ table: t.name, columns: t.columns }))
      // 16 heap pages at a time. Not a cursor: PGlite hangs on a FETCH of large rows.
      for (let p = 0; p < sizes[i]; p += 16) {
        check()
        const { rows } = await db.query<{ j: string }>(`SELECT to_jsonb(t)::text AS j FROM ${t.name} t WHERE ctid >= $1::tid AND ctid < $2::tid`, [`(${p},0)`, `(${p + 16},0)`])
        for (const r of rows) await write(r.j)
        done += Math.min(16, sizes[i] - p)
        report({ done, bytes })
      }
    }
    await db.query("COMMIT")
    gz.end()
    await once(out, "finish")
    renameSync(`${file}.partial`, file)
  } catch (e) {
    await db.query("ROLLBACK").catch(() => {})
    gz.destroy()
    rmSync(`${file}.partial`, { force: true })
    throw e
  }
  return name
}

// All or nothing: one transaction, so a bad file leaves the current data as it was.
async function restore(db: pg.Client, name: string) {
  const target = new Map((await tables(db)).map((t) => [t.name, t]))
  let table: Table | null = null
  let columns: string[] = []
  let batch: string[] = []
  let size = 0
  let rows = 0
  let read = 0
  const flush = async () => {
    check()
    report({ done: read })
    if (!batch.length || !table) return
    const cols = columns.join(", ")
    await db.query(`INSERT INTO ${table.name} (${cols}) SELECT ${cols} FROM jsonb_populate_recordset(NULL::${table.name}, $1::jsonb)`, [`[${batch.join(",")}]`])
    rows += batch.length
    batch = []
    size = 0
  }

  await db.query("BEGIN")
  try {
    // Foreign keys (some circular) aren't checked: rows go in table by table, and a backup is consistent by construction.
    // ponytail: needs a superuser role, which the built-in database and a local Postgres have; a managed one may not.
    await db.query("SET LOCAL session_replication_role = replica")
    await db.query(`TRUNCATE ${[...target.keys()].join(", ")}`)
    // Opened here: readline drops lines emitted before the loop starts reading.
    const file = path.join(BACKUP_DIR, name)
    const input = createReadStream(file)
    input.on("data", (c) => { read += c.length })
    report({ step: `Restoring ${name}`, done: 0, total: statSync(file).size, bytes: 0 }, true)
    const lines = createInterface({ input: input.pipe(createGunzip()), crlfDelay: Infinity })
    let first = true
    for await (const line of lines) {
      if (!line) continue
      if (first) {
        first = false
        if (!JSON.parse(line).hindsight_backup) throw new Error(`${name} isn't a Hindsight backup.`)
        continue
      }
      if (line.startsWith('{"table":')) {
        await flush()
        const h = JSON.parse(line) as { table: string; columns: string[] }
        table = target.get(h.table) ?? null
        // Columns this version no longer has are dropped; new ones take their defaults.
        columns = table ? h.columns.filter((c) => table!.columns.includes(c)) : []
        continue
      }
      if (!table) continue
      batch.push(line)
      size += line.length
      if (batch.length >= 2000 || size > 8_000_000) await flush()
    }
    await flush()
    for (const t of target.values())
      for (const col of t.serials)
        await db.query(`SELECT setval(pg_get_serial_sequence($1, $2), coalesce((SELECT max(${pg.escapeIdentifier(col)}) FROM ${t.name}), 0) + 1, false)`, [t.name, col])
    await db.query("COMMIT")
  } catch (e) {
    await db.query("ROLLBACK").catch(() => {})
    throw e
  }
  return rows
}

const [cmd, arg] = process.argv.slice(2)
const flag = (n: string) => { const i = process.argv.indexOf(`--${n}`); return i > 0 ? process.argv[i + 1] : undefined }
const db = new pg.Client({ connectionString: await databaseUrl() })
await db.connect()
try {
  if (cmd === "backup") {
    const name = await backup(db, flag("prefix") ?? "hindsight")
    console.log(name)
    report({ state: "done", message: `Saved ${name}.` }, true)
  } else if (cmd === "restore" && isBackupName(arg)) {
    job.kind = "restore"
    // Nothing else may write while everything is replaced.
    if (!tryLock("ingest")) throw new Error("A sync is running; try again when it finishes.")
    if (!tryLock("analysis")) throw new Error("An analysis is running; try again when it finishes.")
    const safety = await backup(db, "before-restore")
    console.log(`current data saved as ${safety}`)
    const rows = await restore(db, arg)
    console.log(`restored ${rows} rows from ${arg}`)
    report({ state: "done", message: `Restored ${rows.toLocaleString()} rows from ${arg}. The data before it is in ${safety}.` }, true)
  } else {
    throw new Error("Usage: node scripts/backup.ts backup | restore <name in ~/.hindsight/backups>")
  }
} catch (e) {
  console.error((e as Error).message)
  report(e instanceof Cancelled ? { state: "cancelled", message: job.kind === "restore" ? "Cancelled; nothing was changed." : "Cancelled." } : { state: "failed", message: (e as Error).message }, true)
  process.exitCode = 1
} finally {
  await db.end()
}

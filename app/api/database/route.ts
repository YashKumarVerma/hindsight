import pg from "pg"
import { prepareDatabase } from "@/lib/background"
import { resetPool } from "@/lib/db"
import { startIngest } from "@/lib/ingest"
import { readConfig, writeConfig } from "@/lib/local-db"

// { url: "postgres://..." } switches to your own Postgres; { url: "" } goes back to the built-in one.
// Checked before saving: a database the app can't reach would take Settings down with it.
export async function PUT(req: Request) {
  if (process.env.DATABASE_URL) return Response.json({ error: "DATABASE_URL is set in the environment; change it there." }, { status: 409 })
  const { url } = (await req.json().catch(() => ({}))) as { url?: unknown }
  const next = typeof url === "string" ? url.trim() : ""
  if (next) {
    if (!/^postgres(ql)?:\/\//.test(next)) return Response.json({ error: "Paste a connection string starting with postgres:// or postgresql://." }, { status: 400 })
    const c = new pg.Client({ connectionString: next, connectionTimeoutMillis: 5000 })
    try {
      await c.connect()
      await c.query("SELECT 1")
    } catch (e) {
      // The sync creates a missing database, so only "does not exist" is fine.
      if ((e as { code?: string }).code !== "3D000") return Response.json({ error: `Couldn't connect: ${(e as Error).message}` }, { status: 400 })
    } finally {
      await c.end().catch(() => {})
    }
  }
  writeConfig({ ...readConfig(), databaseUrl: next || undefined })
  await resetPool()
  // A database that doesn't exist yet can't be prepared; the sync creates it.
  await prepareDatabase().catch(() => startIngest("ui"))
  return Response.json({ ok: true })
}

import { Pool } from "pg"
import { connection } from "next/server"
import { databaseUrl } from "./local-db"

const g = globalThis as unknown as { pool?: Pool }

// No shared pending promise: a "use cache" function may not await one created outside it.
async function pool() {
  if (g.pool) return g.pool
  const url = await databaseUrl()
  if (g.pool) return g.pool
  const p = new Pool({ connectionString: url, max: 10 })
  p.on("error", () => {}) // an idle client lost; the next query reconnects
  return (g.pool = p)
}

// After switching databases in Settings.
export async function resetPool() {
  const old = g.pool
  g.pool = undefined
  await old?.end().catch(() => {})
}

// The built-in database moves to this process when the one hosting it (a sync run from the terminal) exits.
const lost = (e: unknown) => {
  const { code, message } = e as NodeJS.ErrnoException
  return code === "ECONNREFUSED" || code === "ECONNRESET" || /Connection terminated/.test(message ?? "")
}

async function run<T>(sql: string, params: unknown[]): Promise<T[]> {
  try {
    return (await (await pool()).query(sql, params)).rows as T[]
  } catch (e) {
    if (!lost(e)) throw e
    await resetPool()
    return (await (await pool()).query(sql, params)).rows as T[]
  }
}

export async function q<T>(sql: string, params: unknown[] = []): Promise<T[]> {
  await connection()
  return run<T>(sql, params)
}

// For "use cache" functions only: connection() isn't allowed inside a cached scope.
export async function qCached<T>(sql: string, params: unknown[] = []): Promise<T[]> {
  return run<T>(sql, params)
}

export const isUuid = (s: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(s)

import { Pool } from "pg"
import { connection } from "next/server"
import { DATABASE_URL } from "./db-url"

const g = globalThis as unknown as { pool?: Pool }
const pool = (g.pool ??= new Pool({
  connectionString: DATABASE_URL,
  max: 10,
}))

export async function q<T>(sql: string, params: unknown[] = []): Promise<T[]> {
  await connection()
  return (await pool.query(sql, params)).rows as T[]
}

// For "use cache" functions only: connection() isn't allowed inside a cached scope.
export async function qCached<T>(sql: string, params: unknown[] = []): Promise<T[]> {
  return (await pool.query(sql, params)).rows as T[]
}

export const isUuid = (s: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(s)

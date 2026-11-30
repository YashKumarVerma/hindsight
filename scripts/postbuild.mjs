// The standalone server runs from .next/standalone, so it needs the files Next doesn't trace:
// static assets, plus the scripts it spawns (ingest, analyser) with the SQL and pure lib files they import.
import { cpSync, existsSync } from "node:fs"

// PGlite only runs in scripts/db-server.ts, which Next doesn't trace.
for (const dir of ["public", ".next/static", "scripts", "db", "lib", "node_modules/@electric-sql/pglite"])
  if (existsSync(dir)) cpSync(dir, `.next/standalone/${dir}`, { recursive: true })

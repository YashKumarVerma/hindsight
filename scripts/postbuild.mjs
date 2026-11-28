// The standalone server runs from .next/standalone, so it needs the files Next doesn't trace:
// static assets, plus the scripts it spawns (ingest, analyser) with the SQL and pure lib files they import.
import { cpSync, existsSync } from "node:fs"

for (const dir of ["public", ".next/static", "scripts", "db", "lib"])
  if (existsSync(dir)) cpSync(dir, `.next/standalone/${dir}`, { recursive: true })

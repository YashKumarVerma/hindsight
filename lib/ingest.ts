import { spawn } from "node:child_process"
import path from "node:path"

export type IngestSource = "manual" | "cron" | "ui" | "auto"

// Detached, so a sync outlives the request that started it. Overlapping starts are refused by the script's lock.
export function startIngest(source: IngestSource) {
  spawn(process.execPath, [path.join(process.cwd(), "scripts", "ingest.ts")], {
    detached: true,
    stdio: "ignore",
    env: { ...process.env, INGEST_SOURCE: source },
  }).unref()
}

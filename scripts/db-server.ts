// The built-in database: PGlite (Postgres in WASM) on 127.0.0.1, in its own process so a long sync never blocks the app.
// Started on demand by lib/local-db.ts and gone after 10 idle minutes. The port is the lock: only its holder opens the data folder.
import { mkdirSync } from "node:fs"
import net from "node:net"
import path from "node:path"
import { PGlite } from "@electric-sql/pglite"
import { HOME, PORT } from "../lib/local-db.ts"

const IDLE_MS = 10 * 60_000

const server = net.createServer()
await new Promise<void>((resolve, reject) => {
  server.once("error", (e: NodeJS.ErrnoException) => (e.code === "EADDRINUSE" ? process.exit(0) : reject(e)))
  server.listen(PORT, "127.0.0.1", resolve)
})
mkdirSync(HOME, { recursive: true })
const ready = PGlite.create({ dataDir: path.join(HOME, "pgdata") })
ready.then(() => console.log(`${new Date().toISOString()} serving ${path.join(HOME, "pgdata")} on 127.0.0.1:${PORT}`), (e) => {
  console.error(`${new Date().toISOString()} couldn't open the database:`, e)
  process.exit(1)
})

const sockets = new Set<net.Socket>()
let idle: NodeJS.Timeout | undefined
const armIdle = () => { clearTimeout(idle); if (!sockets.size) idle = setTimeout(stop, IDLE_MS) }
server.on("connection", (s) => {
  sockets.add(s)
  clearTimeout(idle)
  s.on("close", () => { sockets.delete(s); armIdle() })
  handle(s, ready)
})
armIdle()

async function stop() {
  server.close()
  for (const s of sockets) s.destroy()
  await (await ready).close()
  process.exit(0)
}
process.on("SIGTERM", stop)
process.on("SIGINT", stop)

// One PGlite session serves every connection, so a client gets it to itself for a whole Query, or Parse..Sync,
// and for as long as it holds a transaction open. pglite-socket's multiplexer interleaves at single messages,
// which lets two clients' extended-protocol steps mix.
let owner: net.Socket | null = null
const waiting: (() => void)[] = []
async function acquire(s: net.Socket) {
  while (owner && owner !== s) await new Promise<void>((r) => waiting.push(r))
  owner = s
}
function release(s: net.Socket) {
  if (owner !== s) return
  owner = null
  for (const r of waiting.splice(0)) r()
}

const SSL_REQUEST = 80877103, GSS_REQUEST = 80877104, CANCEL_REQUEST = 80877102

function handle(s: net.Socket, ready: Promise<PGlite>) {
  let buf = Buffer.alloc(0)
  let started = false
  let unit: Uint8Array[] = []
  let chain = Promise.resolve()

  const run = (msgs: Uint8Array[]) => {
    chain = chain.then(async () => {
      const db = await ready
      await acquire(s)
      try {
        for (const m of msgs) await db.execProtocolRawStream(m, { onRawData: (d) => { if (!s.destroyed) s.write(d) } })
      } finally {
        if (!db.isInTransaction()) release(s)
      }
    }).catch((e) => { console.error("Hindsight database:", (e as Error).message); s.destroy() })
  }

  // Chunks wait until the next message is complete: concatenating on every chunk is quadratic for a large INSERT.
  let chunks: Buffer[] = []
  let queued = 0
  let need = 0
  s.on("data", (d) => {
    chunks.push(d)
    queued += d.length
    if (buf.length + queued < need) return
    buf = Buffer.concat([buf, ...chunks])
    chunks = []
    queued = 0
    for (;;) {
      if (!started) {
        if (buf.length < 8) return void (need = 8)
        const len = buf.readInt32BE(0), code = buf.readInt32BE(4)
        if (buf.length < len) return void (need = len)
        const msg = buf.subarray(0, len)
        buf = buf.subarray(len)
        if (code === SSL_REQUEST || code === GSS_REQUEST) { s.write("N"); continue }
        if (code === CANCEL_REQUEST) { s.end(); return }
        started = true
        run([msg])
        continue
      }
      if (buf.length < 5) return void (need = 5)
      const total = 1 + buf.readInt32BE(1)
      if (buf.length < total) return void (need = total)
      const type = String.fromCharCode(buf[0])
      const msg = buf.subarray(0, total)
      buf = buf.subarray(total)
      if (type === "X") { s.end(); return }
      unit.push(msg)
      if (type === "Q" || type === "S") { run(unit); unit = [] }
    }
  })
  s.on("error", () => {})
  s.on("close", () => {
    chain = chain.then(async () => {
      if (owner !== s) return
      const db = await ready
      if (db.isInTransaction()) await db.exec("ROLLBACK").catch(() => {})
      release(s)
    })
  })
}


import { NextResponse, type NextRequest } from "next/server"

// Transcripts hold secrets: answer only to this machine. The Host check stops DNS rebinding,
// the Origin check stops other sites from posting to the API (which can spend plan usage).
const local = (host: string | null) => {
  if (!host) return false
  const name = host.replace(/:\d+$/, "").toLowerCase()
  return name === "localhost" || name === "127.0.0.1" || name === "[::1]" || name.endsWith(".localhost")
}

export function proxy(req: NextRequest) {
  if (!local(req.headers.get("host"))) return new NextResponse("Hindsight only answers on localhost.", { status: 403 })
  const origin = req.headers.get("origin")
  if (req.method !== "GET" && req.method !== "HEAD" && origin && !local(URL.canParse(origin) ? new URL(origin).host : null))
    return new NextResponse("Cross-site request refused.", { status: 403 })
  return NextResponse.next()
}

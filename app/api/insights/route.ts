import { q } from "@/lib/db"

const STATUSES = new Set(["open", "accepted", "dismissed"])

export async function PATCH(req: Request) {
  const body = (await req.json().catch(() => null)) as { type?: string; id?: string; status?: string } | null
  if (!body || !STATUSES.has(body.status ?? "") || !/^\d+$/.test(body.id ?? "")) {
    return Response.json({ error: "Send { type: 'proposal' | 'finding', id, status: 'open' | 'accepted' | 'dismissed' }." }, { status: 400 })
  }
  const table = body.type === "proposal" ? "claude.skill_proposals" : body.type === "finding" ? "claude.skill_findings" : null
  const key = body.type === "proposal" ? "proposal_id" : "finding_id"
  if (!table) return Response.json({ error: "type must be 'proposal' or 'finding'." }, { status: 400 })
  const rows = await q(`UPDATE ${table} SET status = $1 WHERE ${key} = $2 RETURNING ${key}`, [body.status, body.id])
  return rows.length ? Response.json({ ok: true }) : Response.json({ error: "Not found." }, { status: 404 })
}

import { getToolDetail } from "@/lib/queries"

export async function GET(_req: Request, ctx: RouteContext<"/api/tool-calls/[id]">) {
  const { id } = await ctx.params
  if (!/^\d+$/.test(id)) return Response.json({ error: "Tool call id must be a number" }, { status: 400 })
  const detail = await getToolDetail(id)
  return detail ? Response.json(detail) : Response.json({ error: "Tool call not found" }, { status: 404 })
}

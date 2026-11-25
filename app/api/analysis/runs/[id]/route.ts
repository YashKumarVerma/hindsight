import { getRunDetail } from "@/lib/queries"

export async function GET(_req: Request, ctx: RouteContext<"/api/analysis/runs/[id]">) {
  const { id } = await ctx.params
  if (!/^\d+$/.test(id)) return Response.json({ error: "Run id must be a number." }, { status: 400 })
  const run = await getRunDetail(id)
  return run ? Response.json(run) : Response.json({ error: "Run not found." }, { status: 404 })
}

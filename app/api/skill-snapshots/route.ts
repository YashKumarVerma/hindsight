import { NextResponse } from "next/server"
import { isSnapshotId, listSnapshots, restoreSnapshot, takeSnapshot, touchedSkills } from "@/lib/skill-snapshots"

export async function GET() {
  return NextResponse.json({ snapshots: listSnapshots() })
}

export async function POST(req: Request) {
  const body = await req.json().catch(() => ({}))
  try {
    if (body.action === "snapshot") {
      const { snapshot, created } = takeSnapshot("Taken from Settings")
      return NextResponse.json({ snapshots: listSnapshots(), message: created ? "Snapshot saved." : `Nothing changed since the snapshot of ${snapshot.at}.`, at: created ? null : snapshot.at })
    }
    if (body.action === "restore" && isSnapshotId(body.id)) {
      const { changes } = restoreSnapshot(body.id)
      const n = changes.added.length + changes.changed.length + changes.removed.length
      return NextResponse.json({ snapshots: listSnapshots(), restored: { files: n, skills: touchedSkills(changes) } })
    }
    return NextResponse.json({ error: "Unknown action." }, { status: 400 })
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 500 })
  }
}

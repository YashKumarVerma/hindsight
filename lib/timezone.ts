// Pure, so scripts can use it. Your time zone, read from timestamps your own commands printed (date, git log, psql),
// since transcripts store UTC only. ponytail: maps an offset to a zone; a DST zone seen across a change can pick a neighbour.

// Offsets printed after a clock time in recent Bash results, most common first.
export const OFFSETS_SQL = `
  SELECT o AS offset, count(*)::int AS n FROM (
    SELECT (regexp_matches(result_text, '\\d{2}:\\d{2}:\\d{2}(?:\\.\\d+)?\\s?([+-]\\d{2}:?\\d{2})\\M', 'g'))[1] AS o
    FROM (SELECT result_text FROM claude.tool_calls WHERE tool_name = 'Bash' AND result_text IS NOT NULL ORDER BY called_at DESC LIMIT 3000) r
  ) x GROUP BY 1 ORDER BY 2 DESC`

const minutes = (o: string) => {
  const m = /^([+-])(\d{2}):?(\d{2})$/.exec(o)
  return m ? (m[1] === "-" ? -1 : 1) * (Number(m[2]) * 60 + Number(m[3])) : null
}

export function offsetOf(zone: string, at = new Date()) {
  const name = new Intl.DateTimeFormat("en-US", { timeZone: zone, timeZoneName: "longOffset" }).formatToParts(at).find((p) => p.type === "timeZoneName")?.value
  return name === "GMT" ? 0 : minutes(name?.replace("GMT", "") ?? "")
}

// Most common offset wins; the system zone is kept when it agrees, else the first zone with that offset now.
export function zoneFromOffsets(rows: { offset: string; n: number }[], system: string, at = new Date()): string {
  const counts = new Map<number, number>()
  for (const r of rows) {
    const m = minutes(r.offset)
    if (m != null) counts.set(m, (counts.get(m) ?? 0) + r.n)
  }
  const top = [...counts].sort((a, b) => b[1] - a[1])[0]?.[0]
  if (top == null || offsetOf(system, at) === top) return system
  return Intl.supportedValuesOf("timeZone").find((z) => offsetOf(z, at) === top) ?? system
}

"use client"

import { useMemo, useState } from "react"
import { diffWordsWithSpace, structuredPatch } from "diff"
import { FileDiff, FilePlus } from "lucide-react"
import { cn } from "@/lib/utils"

type Row = { kind: " " | "+" | "-"; text: string; oldNo?: number; newNo?: number; words?: { value: string; changed: boolean }[] }
type Hunk = { header: string; rows: Row[] }

export function diffStats(before: string, after: string) {
  const lines = structuredPatch("a", "b", before, after, "", "", { context: 0 }).hunks.flatMap((h) => h.lines)
  return { added: lines.filter((l) => l[0] === "+").length, removed: lines.filter((l) => l[0] === "-").length }
}

// Pairs each run of removed lines with the added lines after it, so changed words stand out like on GitHub.
function withWords(rows: Row[]) {
  for (let i = 0; i < rows.length; ) {
    if (rows[i].kind !== "-") { i++; continue }
    let j = i
    while (j < rows.length && rows[j].kind === "-") j++
    let k = j
    while (k < rows.length && rows[k].kind === "+") k++
    for (let n = 0; n < Math.min(j - i, k - j); n++) {
      const parts = diffWordsWithSpace(rows[i + n].text, rows[j + n].text)
      rows[i + n].words = parts.filter((p) => !p.added).map((p) => ({ value: p.value, changed: !!p.removed }))
      rows[j + n].words = parts.filter((p) => !p.removed).map((p) => ({ value: p.value, changed: !!p.added }))
    }
    i = k
  }
  return rows
}

function hunks(before: string, after: string, context: number): Hunk[] {
  return structuredPatch("a", "b", before, after, "", "", { context }).hunks.map((h) => {
    let o = h.oldStart
    let n = h.newStart
    const rows = h.lines
      .filter((l) => l[0] !== "\\")
      .map((l): Row => {
        const kind = l[0] as Row["kind"]
        const row: Row = { kind, text: l.slice(1), oldNo: kind !== "+" ? o : undefined, newNo: kind !== "-" ? n : undefined }
        if (kind !== "+") o++
        if (kind !== "-") n++
        return row
      })
    return { header: `@@ -${h.oldStart},${h.oldLines} +${h.newStart},${h.newLines} @@`, rows: withWords(rows) }
  })
}

export function SkillDiff({ before, after, path, className, fill = false }: { before: string; after: string; path: string; className?: string; fill?: boolean }) {
  const [whole, setWhole] = useState(false)
  const isNew = before === ""
  const shown = useMemo(() => hunks(before, after, whole ? 100_000 : 3), [before, after, whole])
  const { added, removed } = useMemo(() => diffStats(before, after), [before, after])

  return (
    <div className={cn("overflow-hidden rounded-lg border bg-background", className)}>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b bg-muted/60 px-3 py-1.5 text-xs">
        {isNew ? <FilePlus className="size-3.5 text-emerald-600 dark:text-emerald-400" /> : <FileDiff className="size-3.5 text-muted-foreground" />}
        <span className="min-w-0 flex-1 truncate font-mono" title={path}>{path}{isNew && <span className="ml-2 text-muted-foreground">new file</span>}</span>
        <span className="font-mono tabular-nums">
          <span className="text-emerald-700 dark:text-emerald-400">+{added}</span> <span className="text-red-700 dark:text-red-400">−{removed}</span>
        </span>
        {!isNew && added + removed > 0 && (
          <button className="text-muted-foreground underline-offset-4 hover:text-foreground hover:underline" onClick={() => setWhole(!whole)}>
            {whole ? "Changes only" : "Whole file"}
          </button>
        )}
      </div>
      {shown.length === 0 ? (
        <p className="p-3 text-sm text-muted-foreground">The rebuilt file is identical to the current one.</p>
      ) : (
        <div className={cn("overflow-auto font-mono text-xs leading-5", !fill && "max-h-[40rem]")}>
          <table className="w-full table-fixed border-collapse">
            <colgroup>
              {!isNew && <col className="w-11" />}
              <col className="w-11" />
              <col className="w-5" />
              <col />
            </colgroup>
            <tbody>
              {shown.map((h, i) => (
                <HunkRows key={i} h={h} showHeader={!whole && !isNew} showOld={!isNew} />
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  )
}

function HunkRows({ h, showHeader, showOld }: { h: Hunk; showHeader: boolean; showOld: boolean }) {
  return (
    <>
      {showHeader && (
        <tr className="bg-sky-500/10 text-muted-foreground">
          <td colSpan={showOld ? 4 : 3} className="px-3 py-0.5">{h.header}</td>
        </tr>
      )}
      {h.rows.map((r, j) => (
        <tr
          key={j}
          className={cn(
            r.kind === "+" && "bg-emerald-500/10",
            r.kind === "-" && "bg-red-500/10",
          )}
        >
          {showOld && <td className={cn("select-none border-r px-2 text-right align-top text-muted-foreground/70", r.kind === "+" && "bg-emerald-500/15", r.kind === "-" && "bg-red-500/15")}>{r.oldNo ?? ""}</td>}
          <td className={cn("select-none border-r px-2 text-right align-top text-muted-foreground/70", r.kind === "+" && "bg-emerald-500/15", r.kind === "-" && "bg-red-500/15")}>{r.newNo ?? ""}</td>
          <td className={cn("select-none text-center align-top", r.kind === "+" && "text-emerald-700 dark:text-emerald-400", r.kind === "-" && "text-red-700 dark:text-red-400")}>{r.kind === " " ? "" : r.kind === "-" ? "−" : "+"}</td>
          <td className="whitespace-pre-wrap break-words pr-3">
            {r.words
              ? r.words.map((w, k) => (
                  <span key={k} className={cn(w.changed && (r.kind === "+" ? "rounded-sm bg-emerald-500/30" : "rounded-sm bg-red-500/30"))}>{w.value}</span>
                ))
              : r.text || " "}
          </td>
        </tr>
      ))}
    </>
  )
}

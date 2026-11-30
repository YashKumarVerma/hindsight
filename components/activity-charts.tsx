"use client"

import { useMemo, useRef, useState } from "react"
import type { DayRow } from "@/lib/queries"
import { cn } from "@/lib/utils"

const LEVEL = ["bg-muted", "bg-[var(--viz-1)]", "bg-[var(--viz-2)]", "bg-[var(--viz-3)]", "bg-[var(--viz-4)]"]
const DOW = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"]
const n = (v: number) => Math.round(v).toLocaleString()
const compact = (v: number) => Intl.NumberFormat("en", { notation: "compact", maximumFractionDigits: 1 }).format(v)
const dayLabel = (d: string) => new Date(`${d}T00:00:00`).toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short", year: "numeric" })
const hourLabel = (h: number) => `${h % 12 || 12} ${h < 12 ? "am" : "pm"}`

// Quartiles of the non-zero values, so one huge day doesn't wash everything else out.
function levels(values: number[]) {
  const nz = values.filter((v) => v > 0).sort((a, b) => a - b)
  const cut = [0.25, 0.5, 0.75].map((p) => nz[Math.floor(p * (nz.length - 1))] ?? 0)
  return (v: number) => (v <= 0 ? 0 : v <= cut[0] ? 1 : v <= cut[1] ? 2 : v <= cut[2] ? 3 : 4)
}

function Legend() {
  return (
    <div className="flex items-center gap-1 text-xs text-muted-foreground">
      Less {LEVEL.map((c) => <span key={c} className={cn("size-2.5 rounded-[3px]", c)} />)} More
    </div>
  )
}

function Tip({ children, left, top }: { children: React.ReactNode; left: string; top: number }) {
  return (
    <div className="pointer-events-none absolute z-10 -translate-x-1/2 -translate-y-full rounded-md border bg-popover px-2.5 py-1.5 text-xs whitespace-nowrap text-popover-foreground shadow-md" style={{ left, top }}>
      {children}
    </div>
  )
}

export function CalendarHeatmap({ daily }: { daily: DayRow[] }) {
  const [hover, setHover] = useState<{ d: DayRow; x: number; y: number } | null>(null)
  const { weeks, months, level } = useMemo(() => {
    const first = new Date(`${daily[0]?.day}T00:00:00`)
    const pad = daily.length ? (first.getDay() + 6) % 7 : 0 // Monday-first rows; no days before the first sync
    const cells: (DayRow | null)[] = [...Array(pad).fill(null), ...daily]
    const weeks: (DayRow | null)[][] = []
    for (let i = 0; i < cells.length; i += 7) weeks.push(cells.slice(i, i + 7))
    const months: { col: number; label: string }[] = []
    weeks.forEach((w, col) => {
      const d = w.find((c) => c && c.day.endsWith("-01")) ?? (col === 0 ? w.find(Boolean) : null)
      if (d) months.push({ col, label: new Date(`${d.day}T00:00:00`).toLocaleDateString(undefined, { month: "short" }) })
    })
    return { weeks, months, level: levels(daily.map((d) => d.prompts)) }
  }, [daily])

  const box = useRef<HTMLDivElement>(null)
  const cols = `1.75rem repeat(${weeks.length}, minmax(0, 1fr))`
  return (
    <div className="space-y-2">
      <div ref={box} className="relative" style={{ maxWidth: `calc(1.75rem + ${weeks.length} * 1.75rem)` }} onMouseLeave={() => setHover(null)}>
        <div className="grid h-4 text-xs text-muted-foreground" style={{ gridTemplateColumns: cols }}>
          {months.map((m) => <span key={m.col} className="whitespace-nowrap" style={{ gridColumn: m.col + 2, gridRow: 1 }}>{m.label}</span>)}
        </div>
        <div className="grid gap-[3px]" style={{ gridTemplateColumns: cols, gridTemplateRows: "repeat(7, auto)", gridAutoFlow: "column" }}>
          {DOW.map((d, i) => <span key={d} className="self-center text-[10px] leading-none text-muted-foreground">{i % 2 === 0 ? d : ""}</span>)}
          {weeks.flatMap((w, col) =>
            Array.from({ length: 7 }, (_, row) => {
              const d = w[row]
              return (
                <div
                  key={`${col}-${row}`}
                  onMouseEnter={(e) => {
                    if (!d) return
                    const c = e.currentTarget.getBoundingClientRect()
                    const b = box.current!.getBoundingClientRect()
                    setHover({ d, x: c.left - b.left + c.width / 2, y: c.top - b.top - 4 })
                  }}
                  className={cn("aspect-square rounded-[3px]", d ? LEVEL[level(d.prompts)] : "bg-transparent", hover?.d === d && d && "ring-2 ring-foreground/60")}
                />
              )
            }),
          )}
        </div>
        {hover && (
          <Tip left={`${hover.x}px`} top={hover.y}>
            <div className="font-medium">{dayLabel(hover.d.day)}</div>
            {hover.d.prompts ? (
              <div className="text-muted-foreground">{n(hover.d.prompts)} prompts · {n(hover.d.tool_calls)} tool calls{hover.d.cost ? ` · $${hover.d.cost.toFixed(2)}` : ""}</div>
            ) : (
              <div className="text-muted-foreground">No prompts</div>
            )}
          </Tip>
        )}
      </div>
      <Legend />
    </div>
  )
}

const METRICS = [
  { key: "prompts", label: "Prompts", fmt: n },
  { key: "tool_calls", label: "Tool calls", fmt: n },
  { key: "output_tokens", label: "Output tokens", fmt: compact },
  { key: "cost", label: "Cost (USD)", fmt: (v: number) => `$${v.toFixed(2)}` },
  { key: "lines", label: "Lines changed", fmt: n },
] as const
type MetricKey = (typeof METRICS)[number]["key"]

export function DailyChart({ daily }: { daily: DayRow[] }) {
  const [metric, setMetric] = useState<MetricKey>("prompts")
  const [hover, setHover] = useState<number | null>(null)
  const m = METRICS.find((x) => x.key === metric)!
  const values = daily.map((d) => d[metric])
  const max = Math.max(...values, 0)
  const nice = max <= 0 ? 1 : (() => { const p = 10 ** Math.floor(Math.log10(max)); return [1, 1.2, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10].find((k) => k * p >= max)! * p })()
  const total = values.reduce((a, b) => a + b, 0)
  const active = values.filter((v) => v > 0).length
  const ticks = daily.map((d, i) => ({ d, i })).filter(({ d }) => d.day.endsWith("-01"))

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-1">
        {METRICS.map((x) => (
          <button
            key={x.key}
            onClick={() => setMetric(x.key)}
            className={cn("rounded-md px-2.5 py-1 text-xs", metric === x.key ? "bg-foreground text-background" : "text-muted-foreground hover:bg-muted")}
          >
            {x.label}
          </button>
        ))}
        <span className="ml-auto text-xs text-muted-foreground">
          {m.fmt(total)} total · {m.fmt(active ? total / active : 0)} per active day
        </span>
      </div>
      <div className="flex gap-2">
        <div className="flex h-44 w-10 flex-col justify-between text-right text-[10px] text-muted-foreground tabular-nums">
          <span>{m.fmt(nice)}</span><span>{m.fmt(nice / 2)}</span><span>0</span>
        </div>
        <div className="relative min-w-0 flex-1" onMouseLeave={() => setHover(null)}>
          <div className="pointer-events-none absolute inset-x-0 top-0 h-44">
            <div className="absolute inset-x-0 top-0 border-t border-dashed border-border" />
            <div className="absolute inset-x-0 top-1/2 border-t border-dashed border-border" />
            <div className="absolute inset-x-0 bottom-0 border-t border-border" />
          </div>
          <div className="flex h-44 items-end gap-px">
            {daily.map((d, i) => (
              <div key={d.day} className="flex h-full min-w-0 flex-1 items-end" onMouseEnter={() => setHover(i)}>
                <div
                  className={cn("w-full rounded-t-[2px] bg-[var(--viz-bar)] transition-opacity", hover != null && hover !== i && "opacity-40")}
                  style={{ height: d[metric] > 0 ? `max(2px, ${(d[metric] / nice) * 100}%)` : 0 }}
                />
              </div>
            ))}
          </div>
          <div className="relative mt-1 h-4 text-[10px] text-muted-foreground">
            {ticks.map(({ d, i }) => (
              <span key={d.day} className="absolute -translate-x-1/2" style={{ left: `${((i + 0.5) / daily.length) * 100}%` }}>
                {new Date(`${d.day}T00:00:00`).toLocaleDateString(undefined, { month: "short" })}
              </span>
            ))}
          </div>
          {hover != null && (
            <Tip left={`${((hover + 0.5) / daily.length) * 100}%`} top={176 - (daily[hover][metric] / nice) * 176 - 6}>
              <div className="font-medium">{dayLabel(daily[hover].day)}</div>
              <div className="text-muted-foreground">{m.fmt(daily[hover][metric])} {m.label.toLowerCase().replace(" (usd)", "")}</div>
            </Tip>
          )}
        </div>
      </div>
    </div>
  )
}

export function PunchCard({ punch }: { punch: { dow: number; hour: number; prompts: number }[] }) {
  const [hover, setHover] = useState<{ dow: number; hour: number; x: number; y: number } | null>(null)
  const box = useRef<HTMLDivElement>(null)
  const grid = useMemo(() => {
    const g = Array.from({ length: 7 }, () => Array(24).fill(0) as number[])
    punch.forEach((p) => { g[p.dow - 1][p.hour] = p.prompts })
    return g
  }, [punch])
  const level = useMemo(() => levels(grid.flat()), [grid])
  const byHour = Array.from({ length: 24 }, (_, h) => grid.reduce((a, row) => a + row[h], 0))
  const maxHour = Math.max(...byHour, 1)

  return (
    <div className="space-y-2">
      <div ref={box} className="relative" onMouseLeave={() => setHover(null)}>
        <div className="ml-9 flex h-10 items-end gap-[3px]" aria-hidden>
          {byHour.map((v, h) => (
            <div key={h} className="flex h-full flex-1 items-end">
              <div className={cn("w-full rounded-t-[2px] bg-[var(--viz-bar)]", hover && hover.hour !== h && "opacity-40")} style={{ height: v ? `max(2px, ${(v / maxHour) * 100}%)` : 0 }} />
            </div>
          ))}
        </div>
        <div className="mt-1 space-y-[3px]">
          {grid.map((row, d) => (
            <div key={d} className="flex items-center">
              <span className="w-9 shrink-0 text-[10px] text-muted-foreground">{DOW[d]}</span>
              <div className="flex flex-1 gap-[3px]">
                {row.map((v, h) => (
                  <div
                    key={h}
                    onMouseEnter={(e) => {
                      const c = e.currentTarget.getBoundingClientRect()
                      const b = box.current!.getBoundingClientRect()
                      setHover({ dow: d, hour: h, x: c.left - b.left + c.width / 2, y: c.top - b.top - 4 })
                    }}
                    className={cn("aspect-square flex-1 rounded-[3px]", LEVEL[level(v)], hover?.dow === d && hover.hour === h && "ring-2 ring-foreground/60")}
                  />
                ))}
              </div>
            </div>
          ))}
        </div>
        <div className="ml-9 mt-1 flex text-[10px] text-muted-foreground">
          {[0, 6, 12, 18].map((h) => <span key={h} className="flex-1">{hourLabel(h)}</span>)}
        </div>
        {hover && (
          <Tip left={`${hover.x}px`} top={hover.y}>
            <div className="font-medium">{DOW[hover.dow]}, {hourLabel(hover.hour)} to {hourLabel((hover.hour + 1) % 24)}</div>
            <div className="text-muted-foreground">{n(grid[hover.dow][hover.hour])} prompts · {n(byHour[hover.hour])} at this hour overall</div>
          </Tip>
        )}
      </div>
      <Legend />
    </div>
  )
}

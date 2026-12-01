import Link from "next/link"
import { ArrowLeft } from "lucide-react"
import { q } from "@/lib/db"

// Only a conversation page: `from` comes from the URL.
export const chatFrom = (v: unknown) => (typeof v === "string" && /^\/s\/[0-9a-f-]{36}$/.test(v) ? v : null)

// For the header of Insights pages opened from a conversation.
export async function BackToChat({ from }: { from: string | null }) {
  if (!from) return null
  const [s] = await q<{ title: string }>(`
    SELECT coalesce(nullif(custom_title, ''), ai_title, nullif(left(last_prompt, 80), ''), left(session_id::text, 8)) AS title
    FROM claude.sessions WHERE session_id = $1`, [from.slice(3)])
  return (
    <Link href={from} className="ml-auto inline-flex min-w-0 items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
      <ArrowLeft className="size-3.5 shrink-0" /><span className="truncate">Back to {s ? `“${s.title}”` : "the conversation"}</span>
    </Link>
  )
}

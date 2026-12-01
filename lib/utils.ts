export { cn } from "cn"

// Carries the conversation an Insights page was opened from, so it can link back.
export const withFrom = (href: string, from: string | null | undefined) =>
  from ? `${href}${href.includes("?") ? "&" : "?"}from=${encodeURIComponent(from)}` : href

"use client"

import { useEffect } from "react"

// Retries for ~2s because the focused card can mount a few frames after hydration.
export function ScrollToFocus({ id }: { id: string }) {
  useEffect(() => {
    let tries = 0
    const t = setInterval(() => {
      const el = document.getElementById(`e-${id}`)
      if (el || ++tries > 40) clearInterval(t)
      el?.scrollIntoView({ block: "center" })
    }, 50)
    return () => clearInterval(t)
  }, [id])
  return null
}

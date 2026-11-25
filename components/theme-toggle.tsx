"use client"

import { Moon, Sun } from "lucide-react"
import { Button } from "@/components/ui/button"

// Runs in <head> before paint: saved choice wins, otherwise follow the OS.
export const themeScript = `(() => {
  const apply = () => {
    let t = null
    try { t = localStorage.getItem("theme") } catch {}
    const dark = t ? t === "dark" : matchMedia("(prefers-color-scheme: dark)").matches
    document.documentElement.classList.toggle("dark", dark)
    document.documentElement.style.colorScheme = dark ? "dark" : "light"
  }
  apply()
  matchMedia("(prefers-color-scheme: dark)").addEventListener("change", apply)
})()`

export function ThemeToggle() {
  function toggle() {
    const dark = !document.documentElement.classList.contains("dark")
    try { localStorage.setItem("theme", dark ? "dark" : "light") } catch {}
    document.documentElement.classList.toggle("dark", dark)
    document.documentElement.style.colorScheme = dark ? "dark" : "light"
  }
  return (
    <Button variant="ghost" size="icon" className="size-7 shrink-0" onClick={toggle} title="Toggle dark mode" aria-label="Toggle dark mode">
      <Sun className="size-4 dark:hidden" />
      <Moon className="hidden size-4 dark:block" />
    </Button>
  )
}

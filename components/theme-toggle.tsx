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

// "system" forgets the saved choice and follows the OS again.
export function setTheme(theme: "dark" | "light" | "system") {
  try {
    if (theme === "system") localStorage.removeItem("theme")
    else localStorage.setItem("theme", theme)
  } catch {}
  const dark = theme === "system" ? matchMedia("(prefers-color-scheme: dark)").matches : theme === "dark"
  document.documentElement.classList.toggle("dark", dark)
  document.documentElement.style.colorScheme = dark ? "dark" : "light"
}

export function ThemeToggle() {
  const toggle = () => setTheme(document.documentElement.classList.contains("dark") ? "light" : "dark")
  return (
    <Button variant="ghost" size="icon" className="size-7 shrink-0" onClick={toggle} title="Toggle dark mode" aria-label="Toggle dark mode">
      <Sun className="size-4 dark:hidden" />
      <Moon className="hidden size-4 dark:block" />
    </Button>
  )
}

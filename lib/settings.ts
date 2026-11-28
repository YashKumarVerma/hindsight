import { q } from "./db"
import { normalise, type Settings } from "./settings-schema"

// One JSON row: few settings, always read together.
export async function getSettings(): Promise<Settings> {
  const [r] = await q<{ value: unknown }>(`SELECT value FROM claude.settings WHERE key = 'app'`)
  return normalise(r?.value)
}

export async function saveSettings(next: Settings) {
  await q(`INSERT INTO claude.settings (key, value, updated_at) VALUES ('app', $1, now())
           ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`, [JSON.stringify(next)])
}

/** Settings panel tabs, in display order (also the `?tab=` URL values). */
export const SETTINGS_TABS = ["general", "tax", "invoice", "security", "backup", "printing"] as const;
export type SettingsTab = (typeof SETTINGS_TABS)[number];

export function parseSettingsTab(raw: string | string[] | undefined): SettingsTab {
  const v = Array.isArray(raw) ? raw[0] : raw;
  return (SETTINGS_TABS as readonly string[]).includes(v ?? "") ? (v as SettingsTab) : "general";
}

export const THEMES = ["light", "dark", "system"] as const;
export type Theme = (typeof THEMES)[number];
export const THEME_COOKIE = "muster_theme";
export const parseTheme = (v: string | undefined): Theme => THEMES.find((t) => t === v) ?? "system";
export const nextTheme = (t: Theme): Theme => (t === "light" ? "dark" : t === "dark" ? "system" : "light");

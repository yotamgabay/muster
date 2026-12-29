export const LANGS = ["en", "he"] as const;
export type Lang = (typeof LANGS)[number];
export const LANG_COOKIE = "troop_lang";
export const parseLang = (v: string | undefined): Lang => LANGS.find((l) => l === v) ?? "en";
export const langDir = (lang: Lang): "ltr" | "rtl" => (lang === "he" ? "rtl" : "ltr");

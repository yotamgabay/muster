"use client";
import { useState } from "react";
import { useStrings } from "@/components/strings";
import { nextTheme, THEME_COOKIE, type Theme } from "@/lib/theme";

/** The Dark mode row in the sidebar: one click cycles light, dark, auto. */
export function ThemeSwitch({ initial }: { initial: Theme }) {
  const t = useStrings();
  const [theme, setTheme] = useState(initial);
  const choose = () => {
    const next = nextTheme(theme);
    setTheme(next);
    // The server reads this cookie, so the right colours are there from the first paint.
    // biome-ignore lint/suspicious/noDocumentCookie: the Cookie Store API is missing from some current browsers
    document.cookie = `${THEME_COOKIE}=${next}; path=/; max-age=31536000; samesite=lax`;
    if (next === "system") delete document.documentElement.dataset.theme;
    else document.documentElement.dataset.theme = next;
  };
  return (
    <button
      type="button"
      title={t.themes[theme]}
      onClick={choose}
      className="flex min-h-10 w-full items-center rounded-lg px-2.5 text-sm text-side-dim hover:bg-sel/55"
    >
      {t.darkMode}
    </button>
  );
}

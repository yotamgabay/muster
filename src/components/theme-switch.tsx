"use client";
import { useState } from "react";
import { THEME_COOKIE, THEMES, type Theme } from "@/lib/theme";

const LABEL: Record<Theme, string> = { light: "Light", dark: "Dark", system: "Auto" };

export function ThemeSwitch({ initial }: { initial: Theme }) {
  const [theme, setTheme] = useState(initial);
  const choose = (next: Theme) => {
    setTheme(next);
    // The server reads this cookie, so the right colours are there from the first paint.
    // biome-ignore lint/suspicious/noDocumentCookie: the Cookie Store API is missing from some current browsers
    document.cookie = `${THEME_COOKIE}=${next}; path=/; max-age=31536000; samesite=lax`;
    if (next === "system") delete document.documentElement.dataset.theme;
    else document.documentElement.dataset.theme = next;
  };
  return (
    <fieldset className="flex gap-1 rounded-md bg-side-raised p-1">
      <legend className="sr-only">Colours</legend>
      {THEMES.map((t) => (
        <label
          key={t}
          className="flex min-h-8 flex-1 cursor-pointer items-center justify-center rounded px-1 text-xs text-side-dim has-checked:bg-side-ink has-checked:font-medium has-checked:text-side has-focus-visible:outline-2 has-focus-visible:outline-side-ink"
        >
          <input
            type="radio"
            name="theme"
            value={t}
            checked={theme === t}
            onChange={() => choose(t)}
            className="sr-only"
          />
          {LABEL[t]}
        </label>
      ))}
    </fieldset>
  );
}

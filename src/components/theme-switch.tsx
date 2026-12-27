"use client";
import { type ReactNode, useState } from "react";
import { THEME_COOKIE, THEMES, type Theme } from "@/lib/theme";

const LABEL: Record<Theme, string> = { light: "Light", dark: "Dark", system: "Auto" };
// Each icon draws on a 24 x 24 grid: a sun, a moon, and a circle half filled for Auto.
const ICON: Record<Theme, ReactNode> = {
  light: (
    <path d="M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8Zm0-6v2m0 16v2m10-10h-2M4 12H2m15.66-5.66-1.41 1.41M7.76 16.24l-1.41 1.41m0-11.32 1.41 1.41m8.48 8.48 1.41 1.41" />
  ),
  dark: <path d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5Z" />,
  system: (
    <>
      <circle cx="12" cy="12" r="8" />
      <path d="M12 4a8 8 0 0 1 0 16Z" fill="currentColor" />
    </>
  ),
};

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
          title={LABEL[t]}
          className="grid size-7 cursor-pointer place-items-center rounded sm:size-9 text-side-dim has-checked:bg-side-ink has-checked:text-side has-focus-visible:outline-2 has-focus-visible:outline-side-ink"
        >
          <input
            type="radio"
            name="theme"
            value={t}
            checked={theme === t}
            onChange={() => choose(t)}
            className="sr-only"
          />
          <svg
            aria-hidden
            viewBox="0 0 24 24"
            className="size-5 fill-none stroke-current stroke-2 sm:size-7"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            {ICON[t]}
          </svg>
          <span className="sr-only">{LABEL[t]}</span>
        </label>
      ))}
    </fieldset>
  );
}

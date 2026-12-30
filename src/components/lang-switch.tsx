"use client";
import { useRouter } from "next/navigation";
import { LANG_COOKIE, type Lang, langDir } from "@/lib/lang";

/** The other language's name, in its own script, so it can always be found. */
const NAME: Record<Lang, string> = { en: "עברית", he: "English" };

/**
 * The language button in the sidebar: it names the other language. The cookie is read by the layout, so the right words
 * and direction are there from the first paint; the page is refreshed, not reloaded, so a recording keeps going.
 */
export function LanguageSwitch({ lang }: { lang: Lang }) {
  const router = useRouter();
  const other: Lang = lang === "en" ? "he" : "en";
  const choose = () => {
    // biome-ignore lint/suspicious/noDocumentCookie: the Cookie Store API is missing from some current browsers
    document.cookie = `${LANG_COOKIE}=${other}; path=/; max-age=31536000; samesite=lax`;
    document.documentElement.lang = other;
    document.documentElement.dir = langDir(other);
    router.refresh();
  };
  return (
    <button
      type="button"
      lang={other}
      onClick={choose}
      className="flex min-h-10 w-full items-center rounded-lg px-2.5 text-sm text-side-dim hover:bg-sel/55"
    >
      {NAME[lang]}
    </button>
  );
}

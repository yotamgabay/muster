import { tokens } from "@/lib/meetings/words";
import { dirOf, shown } from "./shared";

/**
 * A text in which every word can be fixed: a click or Enter on it opens "Fix word" (see words.tsx). Likely jargon and
 * misheard words are underlined. Each word is a native button, inline and unstyled, so it keeps the text's direction and
 * can be reached with the keyboard.
 */
export function Marked({ text, known = [] }: { text: string; known?: string[] }) {
  const rtl = dirOf(text) === "rtl";
  // Keys are the character offsets of the tokens: they are stable, unlike list positions.
  let at = 0;
  const parts = tokens(shown(text), rtl, known).map((t) => {
    const key = at;
    at += t.text.length;
    return { ...t, key };
  });
  return (
    <bdi dir={dirOf(text)}>
      {parts.map((t) => {
        if (!t.word) return <span key={t.key}>{t.text}</span>;
        const word = t.text.replace(/\u2060/g, "");
        return t.marked ? (
          <button
            type="button"
            key={t.key}
            data-word={word}
            className="inline cursor-pointer underline decoration-dotted decoration-2 underline-offset-4 hover:bg-sunk"
          >
            {t.text}
          </button>
        ) : (
          <span key={t.key} data-word={word} className="hover:bg-sunk">
            {t.text}
          </span>
        );
      })}
    </bdi>
  );
}

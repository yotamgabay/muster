import { tokens } from "@/lib/meetings/words";
import { dirOf, shown } from "./shared";

/**
 * A text in which every word can be fixed: a click or Enter on it opens "Fix word" (see words.tsx). Likely jargon and
 * misheard words are underlined. Each marked word is a span with role "button", so a run of English words keeps the
 * text's direction (a <button> is a box of its own, and would reverse "pull request"), and it can be reached with the
 * keyboard.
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
          // biome-ignore lint/a11y/useSemanticElements: a <button> is inline-block and reverses the words of an English phrase in Hebrew text.
          <span
            role="button"
            tabIndex={0}
            key={t.key}
            data-word={word}
            className="cursor-pointer underline decoration-dotted decoration-2 underline-offset-4 hover:bg-sunk"
          >
            {t.text}
          </span>
        ) : (
          <span key={t.key} data-word={word} className="hover:bg-sunk">
            {t.text}
          </span>
        );
      })}
    </bdi>
  );
}

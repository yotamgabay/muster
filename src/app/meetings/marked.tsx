import { tokens } from "@/lib/meetings/words";
import { dirOf, shown } from "./shared";

/**
 * A text in which every word can be fixed: a click or Enter on it opens "Fix word" (see words.tsx). Likely jargon and
 * misheard words are underlined. Words are spans, not buttons, because a button would break the text's direction.
 */
export function Marked({ text, known = [] }: { text: string; known?: string[] }) {
  const rtl = dirOf(text) === "rtl";
  return (
    <bdi dir={dirOf(text)}>
      {tokens(shown(text), rtl, known).map((t, i) => {
        if (!t.word) return <span key={i}>{t.text}</span>;
        const word = t.text.replace(/\u2060/g, "");
        return t.marked ? (
          <span
            key={i}
            data-word={word}
            role="button"
            tabIndex={0}
            className="cursor-pointer underline decoration-dotted decoration-2 underline-offset-4 hover:bg-sunk"
          >
            {t.text}
          </span>
        ) : (
          <span key={i} data-word={word} className="hover:bg-sunk">
            {t.text}
          </span>
        );
      })}
    </bdi>
  );
}

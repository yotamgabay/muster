"use client";
import { useEffect, useState } from "react";
import { inputClass } from "@/components/ui";
import { drawnAt, places, plainClick, unmarked } from "../shared";

const lines = () => document.querySelectorAll<HTMLElement>("#transcript > li");
/** Tells the timeline who the transcript now shows, "" for everyone. */
const tell = (who: string) => window.dispatchEvent(new CustomEvent("troop:picked", { detail: who }));

/**
 * Shows only the lines with these words or by this person. Returns how many have the words, and null
 * without words: Troop does not count how much one person said.
 */
function show(words: string, who: string): number | null {
  const all = !words && !who;
  const ranges: Range[] = [];
  let count = 0;
  for (const l of lines()) {
    const text = l.querySelector("[data-text]")?.firstChild;
    // Searched without right-to-left marks or word joiners, so 'staging. pull' is still found; ranges move past them.
    const drawn = text?.textContent ?? "";
    const plain = unmarked(drawn);
    const found = places(plain, words);
    l.hidden = !all && ((!!who && l.dataset.who !== who) || (!!words && !found.length));
    if (l.hidden) continue;
    count++;
    if (text) {
      const at = drawnAt(plain, drawn);
      for (const [start, end] of found) {
        const r = new Range();
        r.setStart(text, at(start));
        r.setEnd(text, at(end));
        ranges.push(r);
      }
    }
  }
  document.getElementById("transcript")?.toggleAttribute("data-found", !all);
  // Marks the words without touching the text; older browsers go without.
  if ("highlights" in CSS) CSS.highlights.set("found", new Highlight(...ranges));
  return words ? count : null;
}

/**
 * Find in the transcript. It works on the lines that are already on the page, so a two-hour meeting is not
 * sent to the browser a second time.
 */
export function Find({ people, unchecked }: { people: string[]; unchecked: string[] }) {
  const [words, setWords] = useState("");
  const [who, setWho] = useState("");
  const [count, setCount] = useState<number | null>(null);
  // A person with no lines left (moved or merged away) is no filter: the select and the transcript show Everyone.
  const picked = people.includes(who) ? who : "";
  // `people` is new each time the page is drawn again, as after a line moves: the filter is applied again.
  useEffect(() => {
    if (people) setCount(show(unmarked(words).trim(), picked));
  }, [words, picked, people]);
  useEffect(() => {
    const timers: number[] = [];
    // Opens the Transcript tab at a line. The router shows the tab in its own time, so wait until the line is there.
    const reach = (id: string, tries: number) => {
      const line = document.getElementById(id);
      if (!line) return;
      if (!line.getClientRects().length && tries > 0) {
        timers.push(window.setTimeout(() => reach(id, tries - 1), 20));
        return;
      }
      line.scrollIntoView();
      line.focus({ preventScroll: true });
    };
    const go = (hash: string) => {
      history.replaceState(null, "", `?tab=transcript${hash}`);
      timers.push(window.setTimeout(() => reach(hash.slice(1), 100), 0));
    };
    const hashed = () => {
      if (/^#l\d+$/.test(location.hash)) go(location.hash);
    };
    const click = (e: MouseEvent) => {
      const link = (e.target as Element).closest<HTMLAnchorElement>('a[href^="#l"]');
      if (!link || !plainClick(e)) return;
      e.preventDefault();
      show("", "");
      setWords("");
      setWho("");
      tell("");
      go(link.getAttribute("href") ?? "");
    };
    // A name pressed on the timeline.
    const asked = (e: Event) => {
      setWho((e as CustomEvent<string>).detail);
      history.replaceState(null, "", "?tab=transcript");
    };
    window.addEventListener("troop:who", asked);
    document.addEventListener("click", click);
    window.addEventListener("hashchange", hashed);
    // A link from another page arrives with its hash; the browser's own history patch must be in place first.
    timers.push(window.setTimeout(hashed, 0));
    return () => {
      document.removeEventListener("click", click);
      window.removeEventListener("troop:who", asked);
      window.removeEventListener("hashchange", hashed);
      for (const t of timers) clearTimeout(t);
      if ("highlights" in CSS) CSS.highlights.delete("found");
    };
  }, []);
  return (
    <>
      <input
        type="search"
        dir="auto"
        value={words}
        maxLength={100}
        aria-label="Find in the transcript"
        placeholder="Find in the transcript"
        onChange={(e) => setWords(e.target.value)}
        className={`${inputClass} min-w-0 flex-1 basis-32 sm:max-w-64`}
      />
      {people.length > 1 && (
        <select
          aria-label="Who is talking"
          value={picked}
          onChange={(e) => {
            setWho(e.target.value);
            tell(e.target.value);
          }}
          className={`${inputClass} w-auto! min-w-0 max-w-64 flex-1 basis-32`}
        >
          <option value="">Everyone</option>
          {people.map((p) => (
            <option key={p} value={p}>
              {unchecked.includes(p) ? `${p}, not checked` : p}
            </option>
          ))}
        </select>
      )}
      <p role="status" className="text-sm text-dim empty:hidden">
        {count === null ? "" : count === 0 ? "Nothing found" : count === 1 ? "1 place" : `${count} places`}
      </p>
    </>
  );
}

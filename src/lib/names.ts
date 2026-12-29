/** A typed name, tidied: outer and doubled spaces go. What the lead typed is kept otherwise. */
export const tidyName = (name: string) => name.trim().replace(/\s+/g, " ");
/** Names are the same when they differ only in case or spacing. Lower-cased in JS, so Hebrew and other scripts work too. */
export const foldName = (name: string) => tidyName(name).toLocaleLowerCase();

/** The first word of each name, where no other name has it too; else the whole name (namesakes stay apart). */
export function shortNames(names: string[]): string[] {
  const firsts = names.map((n) => n.trim().split(/\s+/)[0] ?? n);
  return names.map((n, i) => {
    const first = firsts[i] ?? n;
    return firsts.filter((f) => f === first).length > 1 ? n : first;
  });
}

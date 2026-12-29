/** A typed name, tidied: outer and doubled spaces go. What the lead typed is kept otherwise. */
export const tidyName = (name: string) => name.trim().replace(/\s+/g, " ");
/** Names are the same when they differ only in case or spacing. Lower-cased in JS, so Hebrew and other scripts work too. */
export const foldName = (name: string) => tidyName(name).toLocaleLowerCase();

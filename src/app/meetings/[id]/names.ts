import type { en } from "@/strings/en";

type Words = typeof en.whoIsWho;

/** "Speaker 2" in the app's language; a name is shown as it is; an empty label is an unknown voice. */
export function speakerText(label: string, t: Words): string {
  const n = /^Speaker (\d+)$/.exec(label)?.[1];
  return n ? t.speaker(Number(n)) : label || t.unknownVoice;
}

/** The help line under the title: how many voices have a name. */
export function namesHelp(t: Words, named: number, total: number): string {
  return t.namesNote(named, total);
}

/** The count beside the title: suggested names to check, else voices with no name. */
export function namesCount(t: Words, unnamed: number, suggested: number): string {
  return suggested > 0 ? t.suggestedCount(suggested) : t.unnamedCount(unnamed);
}

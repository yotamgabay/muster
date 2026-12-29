"use client";
import { createContext, type PropsWithChildren, useContext } from "react";
import { type Lang, parseLang } from "@/lib/lang";
import { en } from "@/strings/en";
import { he } from "@/strings/he";

const FILES = { en, he } as const;
/** English by default, so a component rendered with no provider shows today's English exactly. */
const StringsContext = createContext<typeof en>(en);

/** The layout picks the words for the language: functions cannot cross from server to client, so the file is chosen here. */
export function StringsProvider({ lang, children }: PropsWithChildren<{ lang: Lang }>) {
  return <StringsContext.Provider value={FILES[parseLang(lang)]}>{children}</StringsContext.Provider>;
}

export function useStrings(): typeof en {
  return useContext(StringsContext);
}

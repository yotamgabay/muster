"use client";
import { useStrings } from "@/components/strings";
import { inputClass } from "@/components/ui";

const COUNTS = Array.from({ length: 20 }, (_, i) => i + 1);

/** Knowing the number makes telling voices apart much more reliable, so it is asked before anything runs. */
export function PeopleSelect({ id, value = 0 }: { id: string; value?: number }) {
  const t = useStrings().library;
  return (
    <select id={id} name="people" defaultValue={value} className={inputClass}>
      <option value={0}>{t.notSure}</option>
      {COUNTS.map((n) => (
        <option key={n} value={n}>
          {n}
        </option>
      ))}
    </select>
  );
}

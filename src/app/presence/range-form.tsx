import { useState } from "react";
import { Button, Field, inputClass } from "@/components/ui";
import { PRESENCE, type PresenceStatus } from "@/lib/types";
import type { Words } from "./board";
import type { Brush, Person } from "./cells";

export function RangeForm({
  members,
  today,
  onBook,
  words: w,
  presence,
}: {
  members: Person[];
  today: string;
  onBook: (memberId: number, from: string, to: string, status: Brush) => void;
  words: Words;
  presence: Record<PresenceStatus, string>;
}) {
  const [picked, setPerson] = useState<number>();
  // Falls back to the first person, also when the picked one has left the team.
  const person = members.find((m) => m.id === picked) ?? members[0];
  const [from, setFrom] = useState(today);
  const [to, setTo] = useState(today);
  const [status, setStatus] = useState<PresenceStatus | "clear">("vacation");
  if (!person) return null;
  return (
    <form
      className="grid items-end gap-3 sm:grid-cols-2"
      onSubmit={(e) => {
        e.preventDefault();
        onBook(person.id, from, to, status === "clear" ? null : status);
      }}
    >
      <p className="text-sm text-dim sm:col-span-2">{w.fillsWorkingDays}</p>
      <Field label={w.bookPerson} htmlFor="range-person">
        <select
          id="range-person"
          className={inputClass}
          value={person.id}
          onChange={(e) => setPerson(Number(e.target.value))}
        >
          {members.map((m) => (
            <option key={m.id} value={m.id}>
              {m.name}
            </option>
          ))}
        </select>
      </Field>
      <Field label={w.bookStatus} htmlFor="range-status">
        <select
          id="range-status"
          className={inputClass}
          value={status}
          onChange={(e) => setStatus(e.target.value as PresenceStatus | "clear")}
        >
          {PRESENCE.map((s) => (
            <option key={s} value={s}>
              {presence[s]}
            </option>
          ))}
          <option value="clear">{w.clear}</option>
        </select>
      </Field>
      <Field label={w.bookFrom} htmlFor="range-from">
        <input
          id="range-from"
          type="date"
          required
          className={inputClass}
          value={from}
          onChange={(e) => {
            setFrom(e.target.value);
            if (e.target.value > to) setTo(e.target.value);
          }}
        />
      </Field>
      <Field label={w.bookTo} htmlFor="range-to">
        <input
          id="range-to"
          type="date"
          required
          min={from}
          className={inputClass}
          value={to}
          onChange={(e) => setTo(e.target.value)}
        />
      </Field>
      <Button type="submit" kind="primary" className="sm:col-span-2">
        {w.bookDays}
      </Button>
    </form>
  );
}

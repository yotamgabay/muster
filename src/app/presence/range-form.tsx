import { useState } from "react";
import { Button, Field, inputClass, Panel, PRESENCE_META } from "@/components/ui";
import { PRESENCE, type PresenceStatus } from "@/lib/types";
import type { Brush, Person } from "./cells";

export function RangeForm({
  members,
  today,
  onBook,
}: {
  members: Person[];
  today: string;
  onBook: (memberId: number, from: string, to: string, status: Brush) => void;
}) {
  const [picked, setPerson] = useState<number>();
  // Falls back to the first person, also when the picked one has left the team.
  const person = members.find((m) => m.id === picked) ?? members[0];
  const [from, setFrom] = useState(today);
  const [to, setTo] = useState(today);
  const [status, setStatus] = useState<PresenceStatus | "clear">("vacation");
  if (!person) return null;
  return (
    <Panel title="Book time off" note="Fills working days only.">
      <form
        className="grid items-end gap-3 sm:grid-cols-2 xl:grid-cols-[repeat(4,minmax(0,1fr))_auto]"
        onSubmit={(e) => {
          e.preventDefault();
          onBook(person.id, from, to, status === "clear" ? null : status);
        }}
      >
        <Field label="Person" htmlFor="range-person">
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
        <Field label="Status" htmlFor="range-status">
          <select
            id="range-status"
            className={inputClass}
            value={status}
            onChange={(e) => setStatus(e.target.value as PresenceStatus | "clear")}
          >
            {PRESENCE.map((s) => (
              <option key={s} value={s}>
                {PRESENCE_META[s].label}
              </option>
            ))}
            <option value="clear">Clear</option>
          </select>
        </Field>
        <Field label="From" htmlFor="range-from">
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
        <Field label="To" htmlFor="range-to">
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
        <Button type="submit" kind="primary" className="sm:col-span-2 xl:col-span-1">
          Book days
        </Button>
      </form>
    </Panel>
  );
}

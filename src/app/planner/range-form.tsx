"use client";
import { useRouter } from "next/navigation";
import { useTransition } from "react";
import { Button, Field, inputClass } from "@/components/ui";

export function RangeForm({
  sprints,
  selected,
  start,
  end,
}: {
  sprints: { id: number; label: string }[];
  selected: number | null;
  start: string;
  end: string;
}) {
  const router = useRouter();
  const [busy, run] = useTransition();
  const go = (q: string) => run(() => router.push(`/planner?${q}`, { scroll: false }));
  return (
    <div className="flex flex-wrap items-end gap-x-6 gap-y-3">
      <div className="w-full sm:w-64">
        <Field label="Sprint" htmlFor="sprint">
          <select
            id="sprint"
            className={inputClass}
            value={selected ?? ""}
            onChange={(e) => {
              const el = e.currentTarget;
              if (!e.target.value) return;
              go(`sprint=${e.target.value}`);
              el.closest("dialog")?.close();
            }}
          >
            {selected === null && <option value="">{sprints.length ? "Custom dates" : "No upcoming sprints"}</option>}
            {sprints.map((x) => (
              <option key={x.id} value={x.id}>
                {x.label}
              </option>
            ))}
          </select>
        </Field>
      </div>
      <form
        className="grid w-full grid-cols-2 items-end gap-2 sm:flex sm:w-auto"
        onSubmit={(e) => {
          e.preventDefault();
          const el = e.currentTarget;
          const f = new FormData(el);
          go(new URLSearchParams({ from: String(f.get("from")), to: String(f.get("to")) }).toString());
          el.closest("dialog")?.close();
        }}
      >
        <Field label="From" htmlFor="from">
          <input key={start} id="from" name="from" type="date" required defaultValue={start} className={inputClass} />
        </Field>
        <Field label="To" htmlFor="to">
          <input key={end} id="to" name="to" type="date" required defaultValue={end} className={inputClass} />
        </Field>
        <Button type="submit" disabled={busy} className="col-span-2">
          Compare these dates
        </Button>
      </form>
    </div>
  );
}

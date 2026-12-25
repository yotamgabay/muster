import { expect, it } from "vitest";
import { openSprints, select } from "@/app/planner/select";
import { addDays, dayRange, fromDay, today } from "@/lib/dates";
import type { Snapshot, Sprint } from "@/lib/types";

const at = (day: string) => fromDay(day).toISOString();
const snap = (sprints: Sprint[]) => ({ sprints, settings: { workWeek: [0, 1, 2, 3, 4] } }) as unknown as Snapshot;
const active: Sprint = {
  id: 1,
  name: "S1",
  state: "active",
  startAt: at(addDays(today(), -3)),
  endAt: at(addDays(today(), 10)),
};
const undated = (id: number): Sprint => ({ id, name: `S${id}`, state: "future", startAt: null, endAt: null });

it("offers undated future sprints straight after the active one, with the same length", () => {
  const s = snap([undated(3), undated(2), active]);
  const next = select(s);
  expect(next).toMatchObject({ sprintId: 2, estimated: true, start: addDays(today(), 11) });
  expect(dayRange(next.start, next.end)).toHaveLength(14);
  expect(openSprints(s).map((x) => x.sprintId)).toEqual([1, 2, 3]);
  expect(select(s, { sprint: "3" }).start).toBe(addDays(next.end, 1));
});
it("falls back to the active sprint, then to the next two weeks", () => {
  expect(select(snap([active]))).toMatchObject({ sprintId: 1, start: today(), end: addDays(today(), 10) });
  expect(select(snap([]))).toMatchObject({ sprintId: null, name: "Next two weeks" });
});

import { expect, it } from "vitest";
import { formatDays } from "@/lib/dates";

it("says a time under a twentieth of a day is less than a day, not 0.0 days", () => {
  expect(formatDays(0)).toBe("less than a day");
  expect(formatDays(0.049)).toBe("less than a day");
  expect(formatDays(0.05)).toBe("0.1 days");
  expect(formatDays(null)).toBe("–");
});

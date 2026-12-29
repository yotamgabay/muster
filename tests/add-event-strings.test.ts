import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { AddEvent } from "@/app/meetings/add-event";
import { StringsProvider } from "@/components/strings";
import { en } from "@/strings/en";
import { he } from "@/strings/he";

vi.mock("@/app/meetings/calendar-actions", () => ({ addToCalendar: vi.fn(), calendarDay: vi.fn() }));

// A server render does not run the effect that reads the calendar, so the dialog shows its first state.
const render = (lang: "en" | "he", from: "live" | "demo" = "live") =>
  renderToStaticMarkup(
    createElement(
      StringsProvider,
      { lang },
      createElement(AddEvent, {
        pointId: 1,
        text: "",
        meetingDay: "2026-12-29",
        from,
        onClose: () => {},
      }),
    ),
  );
const words = (html: string) => html.replace(/<[^>]*>/g, " ");

describe("the add-to-calendar dialog", () => {
  it("draws its labels and buttons from the strings in English", () => {
    const out = render("en");
    for (const s of [
      en.library.addEventTitle,
      en.library.eventTitle,
      en.library.eventDate,
      en.library.eventTime,
      en.library.eventLength,
      en.library.hourHalf,
      en.library.saveEvent,
    ]) {
      expect(out).toContain(s);
    }
  });

  it("says that sample data is never sent, and only on a demo screen", () => {
    expect(render("en", "demo")).toContain(en.library.sampleNotSent);
    expect(render("en", "live")).not.toContain(en.library.sampleNotSent);
    expect(render("he", "demo")).toContain(he.library.sampleNotSent);
  });

  it("has no English words on a Hebrew screen, and is not forced left to right", () => {
    const out = render("he");
    expect(out).toContain(he.library.addEventTitle);
    expect(out).toContain(he.library.eventTitle);
    expect(out).not.toContain('dir="ltr"');
    expect(words(out)).not.toMatch(/[A-Za-z]{3,}/);
  });

  it("has no unused search key in the library strings", () => {
    expect(en.library).not.toHaveProperty("search");
    expect(he.library).not.toHaveProperty("search");
  });
});

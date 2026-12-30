import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { type SidebarPerson, SidebarTeam } from "@/components/sidebar-team";
import { shortNames } from "@/lib/names";
import type { PresenceStatus } from "@/lib/types";

const person = (
  id: number,
  short: string,
  status: PresenceStatus | null,
  name = short,
  inCall = false,
): SidebarPerson => ({
  id,
  name,
  short,
  status,
  inCall,
});
const render = (people: SidebarPerson[]) => renderToStaticMarkup(createElement(SidebarTeam, { people }));
/** The class of the dot drawn in each row, in order. */
const dots = (html: string) => [...html.matchAll(/<span aria-hidden="true" class="([^"]*)"/g)].map((m) => m[1] ?? "");

describe("SidebarTeam", () => {
  it("draws nothing with nobody on the team", () => {
    expect(render([])).toBe("");
  });

  it("links each person to their page, with the full name as the title of the short one", () => {
    const html = render([person(3, "Dana", "office", "Dana Cohen"), person(5, "Omer", null)]);
    expect(html).toContain('href="/people/3"');
    expect(html).toContain('href="/people/5"');
    expect(html).toContain('<bdi title="Dana Cohen" class="min-w-0 flex-1 truncate">Dana</bdi>');
  });

  it("links the heading to Presence", () => {
    expect(render([person(1, "Dana", "office")])).toMatch(/<a [^>]*href="\/presence"[^>]*>On the team<\/a>/);
  });

  it("draws a green dot for office and remote, an accent dot for a call, and a hollow one for leave or none", () => {
    const html = render([
      person(1, "Dana", "office"),
      person(2, "Omer", "remote"),
      person(3, "Ran", "office", "Ran", true),
      person(4, "Noa", "vacation"),
      person(5, "Eli", "sick"),
      person(6, "Tal", "other"),
      person(7, "Yael", null),
    ]);
    const [a, b, c, d, e, f, g] = dots(html);
    expect(a).toContain("bg-ok");
    expect(b).toContain("bg-ok");
    expect(c).toContain("bg-brand");
    expect(c).not.toContain("bg-ok");
    for (const hollow of [d, e, f, g]) {
      expect(hollow).toContain("border-dim");
      expect(hollow).not.toContain("bg-ok");
    }
  });

  it("writes In a call or Away beside the name, nothing for office, and says Not marked with no status", () => {
    const html = render([
      person(1, "Dana", "office"),
      person(2, "Ran", "office", "Ran", true),
      person(3, "Noa", "vacation"),
      person(4, "Yael", null),
    ]);
    expect(html).not.toMatch(/text-dim">Office</);
    expect(html).toMatch(/text-dim">In a call<\/span>/);
    expect(html).toMatch(/text-dim">Away<\/span>/);
    expect(html).not.toContain("Vacation</span>");
    expect(html).toContain('<span class="sr-only">Not marked</span>');
  });

  it("shows the full status as the row's title, so a vacation reads Vacation on hover", () => {
    expect(render([person(1, "Noa", "vacation")])).toContain('title="Vacation"');
  });
});

describe("shortNames", () => {
  it("uses the first word of each name where it is unique", () => {
    expect(shortNames(["Dana Cohen", "Omer Levi"])).toEqual(["Dana", "Omer"]);
  });

  it("keeps the whole name for namesakes, and uses the first word for the rest", () => {
    expect(shortNames(["Dana Cohen", "Dana Levi", "Omer Levi"])).toEqual(["Dana Cohen", "Dana Levi", "Omer"]);
  });

  it("handles Hebrew names the same way", () => {
    expect(shortNames(["דנה כהן", "עומר לוי"])).toEqual(["דנה", "עומר"]);
    expect(shortNames(["דנה כהן", "דנה לוי"])).toEqual(["דנה כהן", "דנה לוי"]);
  });

  it("keeps a single name as it is", () => {
    expect(shortNames(["Dana"])).toEqual(["Dana"]);
  });

  it("does not leave the comma of a name with a role after the first word", () => {
    expect(shortNames(["רונית, מנהלת מוצר", "Alex"])).toEqual(["רונית", "Alex"]);
  });
});

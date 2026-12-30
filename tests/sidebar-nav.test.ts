import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { Nav } from "@/components/nav";

vi.mock("next/navigation", () => ({
  usePathname: () => "/",
}));

describe("Nav counts", () => {
  const html = renderToStaticMarkup(createElement(Nav, { counts: { today: 5, reviews: 0 } }));
  /** The markup of the link whose address is given, up to its closing tag. */
  const link = (href: string) => {
    const start = html.indexOf(`href="${href}"`);
    return html.slice(start, html.indexOf("</a>", start));
  };

  it("puts the Today count after its label, in its own span", () => {
    expect(link("/")).toMatch(/>Today<\/span><span[^>]*>5<\/span>$/);
  });

  it("shows no count for Reviews at zero, and none for Meetings", () => {
    expect(link("/reviews")).not.toMatch(/<span[^>]*>\d+<\/span>/);
    expect(link("/meetings")).not.toMatch(/<span[^>]*>\d+<\/span>/);
    expect(html).not.toContain(">0<");
  });
});

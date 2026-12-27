import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { TodayTable } from "@/app/today";
import { TicketText } from "@/components/ticket-text";
import type { TodayPerson } from "@/lib/brief";

const url = "https://acme.atlassian.net/browse/ORB-527";
const links = { "ORB-527": url };
const anchors = (html: string) => html.split("<a ").length - 1;

describe("TicketText", () => {
  it("links a known key and leaves the rest of the text plain", () => {
    const html = renderToStaticMarkup(createElement(TicketText, { text: "Finished ORB-527, Thing.", links }));
    expect(html).toBe(
      `Finished <a href="${url}" target="_blank" rel="noreferrer" class="font-medium underline underline-offset-2">ORB-527</a>, Thing.`,
    );
  });

  it("links a lower-case key in a pull request title, showing it as written", () => {
    const html = renderToStaticMarkup(createElement(TicketText, { text: "Fix orb-527 retry", links }));
    expect(html).toContain(`href="${url}"`);
    expect(html).toContain(">orb-527</a>");
    expect(anchors(html)).toBe(1);
  });

  it("keeps an unknown key and a partial key as plain text", () => {
    const unknown = renderToStaticMarkup(createElement(TicketText, { text: "See ORB-999 and ORB-52", links }));
    expect(anchors(unknown)).toBe(0);
    expect(unknown.replace(/<!-- -->/g, "")).toBe("See ORB-999 and ORB-52");
  });

  it("renders plain text with no links", () => {
    const html = renderToStaticMarkup(createElement(TicketText, { text: "Finished ORB-527" }));
    expect(html).toBe("Finished ORB-527");
  });
});

describe("TodayTable pull request rows with ticket links", () => {
  // A pull request with no ticket of its own: its title is the only text, with the arrow after it.
  const people: TodayPerson[] = [
    {
      member: null,
      status: null,
      rows: [
        {
          id: "pull:1",
          ticket: null,
          title: "ORB-527 Retire old export",
          href: url,
          state: "review",
          days: 3,
          usual: null,
          n: 0,
          over: false,
          wait: null,
        },
      ],
    },
  ];

  it("renders the key in the title as a link when links are given", () => {
    const html = renderToStaticMarkup(createElement(TodayTable, { people, work: true, links }));
    expect(html).toContain(`<a href="${url}" target="_blank" rel="noreferrer"`);
    expect(html).toContain(">ORB-527</a> Retire old export");
  });

  it("renders the title as plain text without links, with only the arrow as a link", () => {
    const html = renderToStaticMarkup(createElement(TodayTable, { people, work: true }));
    expect(anchors(html)).toBe(1);
    expect(html).toContain("ORB-527 Retire old export");
    expect(html).not.toContain('class="font-medium underline underline-offset-2"');
  });
});

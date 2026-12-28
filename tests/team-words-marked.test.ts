import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { Marked } from "@/app/meetings/marked";

describe("English in Hebrew text", () => {
  it("marks each English word as a span, not a button, so a phrase keeps its order", () => {
    const html = renderToStaticMarkup(createElement(Marked, { text: "בודקים את pull request היום" }));
    expect(html).not.toContain("<button");
    expect(html.match(/role="button"/g)).toHaveLength(2);
    expect(html).toContain('data-word="pull"');
    expect(html).toContain('data-word="request"');
  });
});

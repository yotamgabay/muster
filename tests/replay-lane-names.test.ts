import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { Lane, Lanes } from "@/app/meetings/[id]/lanes";
import { Replay } from "@/app/meetings/[id]/replay";
import { ShellProvider } from "@/components/shell-context";

const TWO_LANES: Lane[] = [
  { name: "Speaker 1", share: 43, blocks: [] },
  { name: "Speaker 2", share: 57, blocks: [] },
];

const render = (lanes: Lane[] = TWO_LANES) =>
  renderToStaticMarkup(
    createElement(
      ShellProvider,
      { demo: false, team: [] },
      createElement(Replay, {
        lines: [],
        markers: [],
        sound: false,
        dir: "ltr",
        prompt: null,
        lanes: { end: 100, talk: 100, lanes } as Lanes,
      }),
    ),
  );

const SR = '<span class="sr-only">estimated share of talk</span>';

/** The class list of the label `<p>` and of the name `<bdi>` for one lane. */
const label = (html: string, name: string) => {
  const match = html.match(new RegExp(`<p class="([^"]*)"><bdi class="([^"]*)" title="${name}">`));
  if (!match) throw new Error(`no label for ${name}`);
  return { para: (match[1] ?? "").split(" "), name: (match[2] ?? "").split(" ") };
};

describe("Replay lane names", () => {
  it("shows the full lane name as the name's text", () => {
    const html = render();
    expect(html).toContain('title="Speaker 1">Speaker 1</bdi>');
    expect(html).toContain('title="Speaker 2">Speaker 2</bdi>');
  });

  it("lets a long name wrap instead of truncating it, and only truncates from sm up", () => {
    const { name } = label(render(), "Speaker 1");
    expect(name).toContain("[overflow-wrap:anywhere]");
    expect(name).toContain("sm:truncate");
    expect(name).not.toContain("truncate");
  });

  it("stacks the name and share below sm and sets them side by side from sm up", () => {
    const { para } = label(render(), "Speaker 1");
    expect(para).toContain("flex-col");
    expect(para).toContain("sm:flex-row");
  });

  it("still shows the share and keeps the full name in title", () => {
    const html = render();
    expect(html).toContain(">43%</span>");
    expect(html).toContain('title="Speaker 1"');
  });

  it("no longer shows the talk share sentence", () => {
    const html = render();
    expect(html).not.toContain("estimated from when each line starts");
    expect(html).not.toContain("of talk, estimated");
  });

  it("marks each percentage with a hover text saying it is an estimated share of talk", () => {
    const html = render();
    expect(html).toContain('title="Estimated share of talk">43%</span>');
    expect(html).toContain('title="Estimated share of talk">57%</span>');
  });

  it("gives each lane screen reader text saying the same", () => {
    const html = render();
    expect(html.split(SR).length - 1).toBe(2);
  });

  it("gives an unchecked lane the hover text and screen reader text, and still shows not checked", () => {
    const html = render([{ name: "Speaker 3", share: 0, unchecked: true, blocks: [] }]);
    expect(html).toContain('title="Estimated share of talk">0%</span>');
    expect(html).toContain(SR);
    expect(html).toContain("not checked");
  });

  it("renders neither the hover text nor the screen reader text with no lanes", () => {
    const html = render([]);
    expect(html).not.toContain("Estimated share of talk");
    expect(html).not.toContain("estimated share of talk");
  });
});

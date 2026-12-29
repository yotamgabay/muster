import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { Replay } from "@/app/meetings/[id]/replay";
import { ShellProvider } from "@/components/shell-context";

const render = () =>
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
        lanes: {
          end: 100,
          talk: 100,
          lanes: [
            { name: "Speaker 1", share: 43, blocks: [] },
            { name: "Speaker 2", share: 57, blocks: [] },
          ],
        },
      }),
    ),
  );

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
});

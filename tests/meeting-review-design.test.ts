import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { Header } from "@/app/meetings/[id]/review";
import { Share } from "@/app/meetings/[id]/share";
import { StringsProvider } from "@/components/strings";
import { Fold } from "@/components/ui";

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
const page = read("../src/app/meetings/[id]/page.tsx");
const review = read("../src/app/meetings/[id]/review.tsx");

describe("the meeting review header", () => {
  const html = renderToStaticMarkup(
    createElement(
      StringsProvider,
      { lang: "en" },
      createElement(
        Header,
        {
          title: "Sprint review",
          day: "2026-01-05",
          today: "2026-01-05",
          seconds: 600,
          withName: "",
          tasks: [{ id: 1, line: null, at: null, checked: false }],
          children: createElement(Share, { markdown: "# Sprint review", html: "<h1>Sprint review</h1>" }),
        },
      ),
    ),
  );

  it("shows Back, the title, Share summary and the primary Check next task", () => {
    expect(html).toContain('aria-label="All meetings"');
    expect(html).toContain("Sprint review");
    expect(html).toContain("Share summary");
    expect(html).toMatch(/class="[^"]*px-\[18px\][^"]*"[^>]*>Check next task<\/button>/);
  });

  it("keeps Download and Jira out of the header", () => {
    expect(html).not.toContain("Download .md");
    expect(html).not.toContain("Create Jira tasks");
  });
});

describe("the Who is who box", () => {
  it("is closed by default", () => {
    const html = renderToStaticMarkup(
      createElement(Fold, { title: "Who is who", children: createElement("p", null, "x") }),
    );
    expect(html.startsWith("<details")).toBe(true);
    expect(html.slice(0, html.indexOf(">"))).not.toContain("open");
  });

  it("comes after the sections when there is a summary, and is never open", () => {
    expect(page.lastIndexOf("<Fold title={W.title}")).toBeGreaterThan(page.indexOf("<Sections"));
    expect(page).not.toMatch(/<Fold[^>]*\sopen[\s>]/);
  });
});

describe("the meeting review screen's parts", () => {
  it("puts Download first in the menu, under the summary-or-points condition", () => {
    const menu = page.slice(page.indexOf("const changes"), page.indexOf('<Part title="Name and kind"'));
    expect(menu).toContain("<Download markdown={markdown} file={fileName(m.title, m.day)} />");
    expect(menu).toContain("(m.summary || points.length > 0) && (");
  });

  it("keeps Jira out of the header and shows it once under the task list, for non-1:1 meetings", () => {
    const header = page.slice(page.indexOf("<Header"), page.indexOf("</Header>"));
    expect(header).not.toContain("JiraTasks");
    expect(page).toContain(
      "jira={points.length > 0 && !oneOnOne ? <JiraTasks meetingId={m.id} from={from} /> : undefined}",
    );
    expect(review).toContain('{jira && <div className="mt-4">{jira}</div>}');
  });

  it("puts the change menu before the copy button in the header", () => {
    expect(page.indexOf("<ChangeMenu key")).toBeLessThan(page.indexOf("<Share key"));
  });

  it("gives the Edit button its design class", () => {
    expect(review).toContain("min-h-8 rounded-[8px] px-[6px] font-medium text-brand");
  });
});

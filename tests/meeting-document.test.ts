import { describe, expect, it } from "vitest";
import { type Doc, fileName, toHtml, toMarkdown } from "@/app/meetings/document";
import { formatDay } from "@/lib/dates";

const english: Doc = {
  lang: "en",
  title: "Sprint retro",
  day: "2026-01-05",
  people: ["Dana", "Noor, not checked"],
  summary: "We shipped.\nTwo left.",
  items: [
    { kind: "todo", text: "Ship the build", who: "Dana", day: "2026-01-09", done: false },
    { kind: "todo", text: "Write the docs", who: "", day: "", done: true },
    { kind: "decision", text: "Use the new pipeline", who: "", day: "", done: false },
    { kind: "change", text: "Slow reviews", who: "", day: "", done: false },
    { kind: "question", text: "Who owns rollback?", who: "", day: "", done: false },
  ],
};

const hebrew: Doc = {
  lang: "he",
  title: "סיכום ספרינט",
  day: "2026-01-05",
  people: [],
  summary: "",
  items: [
    { kind: "todo", text: "PR 12 מחכה לסקירה.", who: "Dana, not checked", day: "2026-01-09", done: false },
    { kind: "todo", text: "ORB-412 לבדוק את הפריסה", who: "", day: "", done: false },
    { kind: "change", text: "לקצר את הסקירות", who: "", day: "", done: false },
  ],
};

/** The Markdown in blocks, as a reader sees them. */
const blocksOf = (md: string) => md.split("\n\n");

describe("the summary as Markdown, in English", () => {
  it("has the headings in order, with the owner and date on action items", () => {
    const blocks = blocksOf(toMarkdown(english));
    expect(blocks[0]).toBe("# Sprint retro");
    expect(blocks[1]).toContain("5 January 2026");
    expect(blocks[2]).toBe("People: Dana · Noor, not checked");
    // Each line of the summary is its own paragraph, so a Markdown viewer shows the break.
    expect(blocks[3]).toBe("## Summary\nWe shipped.");
    expect(blocks[4]).toBe("Two left.");
    expect(blocks[5]).toBe("## Decisions\n- Use the new pipeline");
    expect(blocks[6]).toBe("## Action items\n- Ship the build (Dana · 9 Jan)\n- Write the docs (done)");
    // Each heading and each list is its own block, separated by a blank line.
    expect(blocks[7]).toBe("## Follow-ups");
    expect(blocks[8]).toBe("### What to change\n- Slow reviews");
    expect(blocks[9]).toBe("### Open questions\n- Who owns rollback?");
    expect(blocks).toHaveLength(10);
  });

  it("makes each summary line its own paragraph, and skips blank lines", () => {
    expect(toMarkdown(english)).toContain("## Summary\nWe shipped.\n\nTwo left.");
    const md = toMarkdown({ ...english, summary: "We shipped.\n\n  \nTwo left." });
    expect(md).toContain("## Summary\nWe shipped.\n\nTwo left.");
  });

  it("keeps a name with a comma apart from the next person", () => {
    const md = toMarkdown({ ...english, people: ["Cohen, Dana", "Noor, not checked"] });
    expect(md).toContain("People: Cohen, Dana · Noor, not checked");
  });

  it("leaves out empty sections and their headings", () => {
    const md = toMarkdown({ ...english, summary: "", people: [], items: [english.items[2]!] });
    const blocks = blocksOf(md);
    expect(blocks).toHaveLength(3);
    expect(blocks[2]).toBe("## Decisions\n- Use the new pipeline");
    for (const heading of ["Summary", "People", "Action items", "Follow-ups"]) expect(md).not.toContain(heading);
  });

  it("shows < as typed", () => {
    const md = toMarkdown({
      ...english,
      title: "Fix <Button>",
      summary: "<div> breaks.\nKeep `<Link>` as is.",
      people: ["Dana <QA>"],
      items: [{ kind: "todo", text: "Drop <Modal>", who: "<ops>", day: "", done: false }],
    });
    expect(md).toContain("# Fix \\<Button>");
    expect(md).toContain("\\<div> breaks.");
    expect(md).toContain("Keep \\`\\<Link>\\` as is.");
    expect(md).toContain("People: Dana \\<QA>");
    expect(md).toContain("- Drop \\<Modal> (\\<ops>)");
    // Backticks are escaped too, so no code span forms around the tag.
    expect(toMarkdown({ ...english, title: "Odd ` <Tab> ``" })).toContain("# Odd \\` \\<Tab> \\`\\`");
  });

  it("does not let an escaped backtick open raw HTML", () => {
    const md = toMarkdown({ ...english, title: '\\` <img src="https://attacker.example/p.png"> `' });
    // The backslash before each "<" and "`" is what a viewer reads as typed text, so the tag is escaped, not bare.
    expect(md).toContain("\\\\\\` \\<img");
    expect(md).not.toMatch(/(?<!\\)<img/);
  });
});

describe("the summary as Markdown, in Hebrew", () => {
  it("has Hebrew headings and the date in Hebrew", () => {
    const md = toMarkdown(hebrew);
    expect(md).toContain("## משימות");
    expect(md).toContain("## המשך טיפול\n\n### מה לשנות\n- לקצר את הסקירות");
    const day = { weekday: "long", day: "numeric", month: "long", year: "numeric" } as const;
    expect(md).toContain(formatDay("2026-01-05", day, "he-IL"));
    expect(md).not.toContain("## Action items");
  });

  it("marks a Hebrew line that starts in English, and keeps a ticket key's hyphen plain", () => {
    const md = toMarkdown(hebrew);
    const date = formatDay("2026-01-09", undefined, "he-IL");
    expect(md).toContain(`- \u200fPR 12 מחכה לסקירה.\u200f (Dana, לא נבדק · \u200f${date})`);
    expect(md).toContain("ORB-412");
    expect(md).not.toContain("ORB\u2060-412");
  });

  it("has no Hebrew text where the heading is English", () => {
    expect(toMarkdown(english)).not.toMatch(/[\u0590-\u08ff]/);
  });
});

describe("items without an owner, a date or a done mark", () => {
  it("leaves the brackets out when nothing is known about them", () => {
    const items = [{ kind: "todo" as const, text: "Check the logs", who: "", day: "", done: false }];
    expect(toMarkdown({ ...english, items }).split("\n")).toContain("- Check the logs");
  });

  it("keeps a date after a Hebrew owner in an English document on its month", () => {
    const md = toMarkdown({
      ...english,
      items: [{ kind: "todo", text: "Check the build", who: "רונית", day: "2026-01-09", done: false }],
    });
    const date = formatDay("2026-01-09", undefined, "en-GB");
    expect(md).toContain(`- Check the build (רונית · \u200e${date})`);
  });

  it("marks a done item and keeps the owner", () => {
    const md = toMarkdown({
      ...english,
      items: [{ kind: "todo", text: "Ship it", who: "Noor", day: "", done: true }],
    });
    expect(md).toContain("- Ship it (Noor · done)");
  });

  it("keeps an owner with a comma apart from the date and done mark", () => {
    const item = { kind: "todo" as const, text: "Ship the build", who: "Cohen, Dana", day: "2026-01-09", done: true };
    expect(toMarkdown({ ...english, items: [item] })).toContain("- Ship the build (Cohen, Dana · 9 Jan · done)");
    expect(toHtml({ ...english, items: [item] })).toContain("<span>(Cohen, Dana · 9 Jan · done)</span>");
  });
});

describe("the summary as HTML", () => {
  it("has dir=rtl for Hebrew and dir=ltr for English", () => {
    expect(toHtml(hebrew)).toContain('<div dir="rtl">');
    expect(toHtml(english)).toContain('<div dir="ltr">');
  });

  it("escapes every piece of text", () => {
    const html = toHtml({
      ...english,
      title: "<script>alert(1)</script>",
      items: [{ ...english.items[0]!, text: "A & B" }],
    });
    expect(html).not.toContain("<script>");
    expect(html).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
    expect(html).toContain("A &amp; B");
  });

  it("keeps a name with a comma apart from the next person", () => {
    const html = toHtml({ ...english, people: ["Cohen, Dana", "Noor, not checked"] });
    expect(html).toContain("<p>People: Cohen, Dana · Noor, not checked</p>");
  });

  it("gives each list item its own direction", () => {
    const html = toHtml(hebrew);
    expect(html).toContain('<li dir="rtl">');
  });

  it("puts the direction mark before a date after a name that reads the other way", () => {
    const html = toHtml({
      ...english,
      items: [{ kind: "todo", text: "Check the build", who: "רונית", day: "2026-01-09", done: false }],
    });
    const date = formatDay("2026-01-09", undefined, "en-GB");
    expect(html).toContain(`<span>(רונית · \u200e${date})</span>`);
  });
});

describe("the file name", () => {
  it("replaces slashes, colons, question marks and other characters a file name cannot have", () => {
    expect(fileName("Dana/Noor: sprint?", "2026-01-05")).toBe("2026-01-05 Dana Noor sprint.md");
    expect(fileName("a\tb", "2026-01-05")).toBe("2026-01-05 a b.md");
  });

  it("keeps Hebrew", () => {
    expect(fileName("סיכום ספרינט", "2026-01-05")).toBe("2026-01-05 סיכום ספרינט.md");
  });

  it("cuts a long title to 80 characters before the extension", () => {
    expect(fileName("a".repeat(200), "2026-01-05")).toBe(`2026-01-05 ${"a".repeat(69)}.md`);
  });
});

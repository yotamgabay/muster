import { describe, expect, it } from "vitest";
import { clock, fileName, filePath, markReplaced, render } from "@/lib/brain/markdown";

const note = {
  uid: "1A2B3C4D5E6F",
  day: "2026-12-29",
  text: "Ship the build on Thursday",
  kind: "decision" as const,
  meeting: "Release: planning #4",
  speaker: "Dana",
  quote: "Let's ship the build on Thursday",
  time: "3:07",
  replaces: null,
};

describe("clock", () => {
  it("formats seconds as m:ss and leaves unknown times empty", () => {
    expect(clock(187.9)).toBe("3:07");
    expect(clock(0)).toBe("0:00");
    expect(clock(null)).toBe("");
    expect(clock(undefined)).toBe("");
  });
});

describe("filePath", () => {
  it("is notes/<day>-<slug>-<8 hex>.md", () => {
    expect(fileName(note)).toBe("2026-12-29-ship-the-build-on-thursday-1a2b3c4d.md");
    expect(filePath(note)).toBe("notes/2026-12-29-ship-the-build-on-thursday-1a2b3c4d.md");
  });

  it("keeps letters and digits of any language and caps the slug at 50", () => {
    const long = filePath({ ...note, text: `${"a".repeat(80)} שלום 2` });
    const slug = long.slice("notes/2026-12-29-".length, -"-1a2b3c4d.md".length);
    expect(slug.length).toBeLessThanOrEqual(50);
    expect(filePath({ ...note, text: "שלום 2" })).toBe("notes/2026-12-29-שלום-2-1a2b3c4d.md");
  });
});

describe("render", () => {
  it("writes front matter with JSON values, the quote, the speaker and the meeting link", () => {
    const md = render(note);
    expect(md).toBe(
      [
        "---",
        'date: "2026-12-29"',
        'meeting: "Release: planning #4"',
        "status: accepted",
        'kind: "decision"',
        'speaker: "Dana"',
        'time: "3:07"',
        'replaces: ""',
        "---",
        "",
        "Ship the build on Thursday",
        "",
        "> Let's ship the build on Thursday",
        "",
        "— Dana, 3:07",
        "",
        "Meeting: [[2026-12-29 Release planning 4]]",
        "",
      ].join("\n"),
    );
  });

  it("leaves the time out when there is none and links the replaced note", () => {
    const md = render({ ...note, speaker: "unknown", time: "", replaces: "2026-12-01-old-9f8e7d6c.md" });
    expect(md).toContain('speaker: "unknown"');
    expect(md).toContain('replaces: "2026-12-01-old-9f8e7d6c"');
    expect(md).toContain("— unknown\n");
    expect(md).toContain("Replaces: [[2026-12-01-old-9f8e7d6c]]");
  });

  it("escapes quote characters in front matter values", () => {
    const md = render({ ...note, speaker: 'Say "hi"' });
    expect(md).toContain('speaker: "Say \\"hi\\""');
  });
});

describe("markReplaced", () => {
  const old = render(note);
  const newName = "2026-12-29-new-aaaaaaaa.md";

  it("sets status to replaced and links the new note once", () => {
    const once = markReplaced(old, newName);
    expect(once).toContain("status: replaced");
    expect(once).not.toContain("status: accepted");
    expect(once).toContain("Replaced by: [[2026-12-29-new-aaaaaaaa]]");
    expect(markReplaced(once, newName)).toBe(once);
  });

  it("keeps all other text", () => {
    const once = markReplaced(old, newName);
    expect(
      once
        .replace("status: replaced", "status: accepted")
        .replace("\n\nReplaced by: [[2026-12-29-new-aaaaaaaa]]\n", "\n"),
    ).toBe(old);
  });
});

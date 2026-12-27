import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { isValidElement, type ReactElement } from "react";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Row } from "@/app/meetings/points";

const dir = mkdtempSync(join(tmpdir(), "muster-meeting-source-"));
let db: typeof import("@/lib/db");
let store: typeof import("@/lib/meetings/store");
let Tabs: typeof import("@/components/tabs").Tabs;
let Points: typeof import("@/app/meetings/points").Points;

beforeAll(async () => {
  process.env.MUSTER_DATA_DIR = dir;
  db = await import("@/lib/db");
  store = await import("@/lib/meetings/store");
  ({ Tabs } = await import("@/components/tabs"));
  ({ Points } = await import("@/app/meetings/points"));
  db.setMode("live");
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const about = { title: "Retro", day: "2026-01-05", kind: "retro" as const };

function elements(node: unknown): ReactElement<Record<string, unknown>>[] {
  if (Array.isArray(node)) return node.flatMap((n) => elements(n));
  if (!isValidElement<Record<string, unknown>>(node)) return [];
  return [node, ...elements(node.props.children)];
}

describe("a point said at 0:00", () => {
  it("says when it was said, and only a line with no time says 'In the transcript'", async () => {
    const id = store.addMeeting(about, {
      voices: ["S1"],
      lines: [
        { voice: 0, at: 0, text: "Ship the build on Friday." },
        { voice: 0, at: null, text: "Agreed." },
      ],
      seconds: 10,
    });
    store.addPoint(id, "todo", "Ship the build");
    store.addPoint(id, "todo", "Tell the team");
    db.db().prepare("UPDATE meeting_point SET line=? WHERE meetingId=? AND text=?").run(1, id, "Ship the build");
    db.db().prepare("UPDATE meeting_point SET line=? WHERE meetingId=? AND text=?").run(2, id, "Tell the team");

    const { default: MeetingPage } = await import("@/app/meetings/[id]/page");
    const page = await MeetingPage({ params: Promise.resolve({ id: String(id) }) });
    const tabs = elements(page).find((el) => el.type === Tabs)!.props.tabs as {
      id: string;
      content: unknown;
    }[];
    const tasks = elements(tabs.find((t) => t.id === "tasks")!.content);
    const rows = tasks.find((el) => el.type === Points)!.props.rows as Row[];

    expect(rows.map((r) => r.source)).toEqual([
      { href: "#l1", time: "0:00" },
      { href: "#l2", time: "" },
    ]);
    store.deleteMeeting(id);
  });
});

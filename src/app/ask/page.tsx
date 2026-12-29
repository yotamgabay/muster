import type { Metadata } from "next";
import { AskScreen } from "@/components/ask-panel";
import { getSettings, listDirectory, listIssues, listMembers } from "@/lib/db";
import { listMeetings } from "@/lib/meetings/store";
import { findTickets } from "@/lib/tickets";

export const metadata: Metadata = { title: "Ask Shlomi" };
export const dynamic = "force-dynamic";

/** The Ask Shlomi screen: the recent questions, and one answer. */
export default async function AskPage() {
  const everyone = listMembers();
  const members = everyone.map((m) => ({ id: m.id, name: m.name, role: m.role, active: m.active }));
  const meetings = listMeetings().map((m) => ({ id: m.id, title: m.title, day: m.day }));
  const settings = getSettings();
  const tickets = findTickets(listIssues(), settings, everyone, listDirectory());
  // How far back history is kept, and how far both syncs reached: "Since" says which days are missing.
  const reach = {
    historyDays: settings.historyDays,
    synced: Math.min(
      settings.jiraSyncedDays ?? settings.historyDays,
      settings.githubSyncedDays ?? settings.historyDays,
    ),
  };

  return (
    <div className="flex max-w-none! flex-1 max-[900px]:flex-col">
      <AskScreen members={members} meetings={meetings} tickets={tickets} reach={reach} />
    </div>
  );
}

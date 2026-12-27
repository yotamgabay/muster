/** Why the Sprint page has little to show, and the one thing to do about it. Pure: everything comes in. */
import type { Snapshot, SyncRun } from "@/lib/types";

export interface Gap {
  title: string;
  label: string;
  href: string;
}

export interface Jira {
  /** The sample team: there is nothing to connect or sync. */
  demo: boolean;
  connected: boolean;
  lastSync: SyncRun | null;
  lastGood: SyncRun | null;
}

const to = (title: string, label: string): Gap => ({ title, label, href: "/settings" });
const START = "Start a sprint in Jira, then sync";

/** The first thing that is missing, or null when a sprint with tickets is running. */
export function sprintGap(s: Snapshot, { demo, connected, lastSync, lastGood }: Jira): Gap | null {
  if (!demo && !connected) return to("Jira is not connected", "Connect Jira in Settings");
  if (!demo && !lastGood) {
    const title = lastSync && !lastSync.ok ? `Jira sync failed: ${lastSync.message}` : "Jira is not synced yet";
    return to(title, "Sync Jira in Settings");
  }
  if (!s.sprints.length) {
    return s.settings.jiraBoardId === null
      ? to("No board set", "Add the Board ID under Jira, More options, then sync")
      : to("The board has no sprints", START);
  }
  const active = s.sprints.find((x) => x.state === "active");
  if (!active) return to("No sprint is running", START);
  if (!s.issues.some((i) => i.sprintId === active.id)) {
    return to("This sprint has no tickets", "Add tickets in Jira, then sync");
  }
  return null;
}

/** Unfinished Jira tickets for the Find or do palette. Pure: the caller reads the rows, so client code can import the type. */
import { isDoneIssue } from "./metrics";
import type { DirectoryUser, Issue, Member, Settings } from "./types";

/** Only what the palette shows: nothing else goes to the browser. */
export interface Ticket {
  key: string;
  title: string;
  owner: string;
  status: string;
  url: string;
}

/** Unfinished synced tickets with a Jira link, sorted by key (ORB-9 before ORB-10). */
export function openTickets(
  issues: Issue[],
  settings: Settings,
  members: Member[],
  directory: DirectoryUser[],
): Ticket[] {
  const jira = new Map(directory.filter((u) => u.source === "jira").map((u) => [u.id, u.name] as const));
  const owner = (assigneeId: string | null): string => {
    if (!assigneeId) return "Unassigned";
    const member = members.find((m) => m.jiraAccountId === assigneeId);
    return member?.name ?? jira.get(assigneeId) ?? "Unknown assignee";
  };
  return issues
    .filter((i) => !isDoneIssue({ settings }, i) && i.url.startsWith("https://"))
    .map((i) => ({
      key: i.key,
      title: i.summary ?? "",
      owner: owner(i.assigneeId),
      status: i.status,
      url: i.url,
    }))
    .sort((a, b) => a.key.localeCompare(b.key, "en", { numeric: true }));
}

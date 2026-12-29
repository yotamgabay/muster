/** Synced Jira tickets for the Find or do palette and for linking ticket keys in the app. Pure: the caller reads the rows, so client code can import the type. */
import { memberName } from "./member-name";
import { isDoneIssue } from "./metrics";
import { SAMPLE_HREF } from "./sample-link";
import type { DirectoryUser, Issue, Member, Settings } from "./types";

/** A Jira link, or the sample link that opens the sample dialog. */
const linked = (url: string) => url.startsWith("https://") || url === SAMPLE_HREF;

/** Only what the palette shows: nothing else goes to the browser. */
export interface Ticket {
  key: string;
  title: string;
  owner: string;
  status: string;
  url: string;
  /** Finished, so the palette lists it only for its exact key. */
  done: boolean;
}

/** Synced tickets with a Jira link, finished ones too, sorted by key (ORB-9 before ORB-10). */
export function findTickets(
  issues: Issue[],
  settings: Settings,
  members: Member[],
  directory: DirectoryUser[],
): Ticket[] {
  const jira = new Map(directory.filter((u) => u.source === "jira").map((u) => [u.id, u.name] as const));
  const owner = (assigneeId: string | null): string => {
    if (!assigneeId) return "Unassigned";
    const member = members.find((m) => m.jiraAccountId === assigneeId);
    if (member) return memberName(member, members);
    return jira.get(assigneeId) ?? "Unknown assignee";
  };
  return issues
    .filter((i) => linked(i.url))
    .map((i) => ({
      key: i.key,
      title: i.summary ?? "",
      owner: owner(i.assigneeId),
      status: i.status,
      url: i.url,
      done: isDoneIssue({ settings }, i),
    }))
    .sort((a, b) => a.key.localeCompare(b.key, "en", { numeric: true }));
}

/** Upper-case key to Jira URL, for every synced ticket with an https link, finished ones included. */
export function ticketLinks(issues: Issue[]): Record<string, string> {
  const links: Record<string, string> = {};
  for (const i of issues) {
    if (linked(i.url)) links[i.key.toUpperCase()] = i.url;
  }
  return links;
}

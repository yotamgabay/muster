import type { IssueFlow } from "@/lib/types";
import { en } from "@/strings/en";

/** Where a figure comes from: Jira (tickets), GitHub (pull requests), or both. */
export type From = "jira" | "github" | "both";

/** Review figures come from GitHub only where a ticket with a linked pull request gave that figure a number; Jira statuses time the rest. */
export const reviewFrom = (flows: IssueFlow[], ...keys: ("devDays" | "reviewDays")[]): From =>
  flows.some((f) => f.pull && keys.some((k) => f[k] !== null)) ? "both" : "jira";

const JIRA = "M8 1l7 7-7 7-7-7ZM8 5.5L5.5 8 8 10.5 10.5 8Z";
const GITHUB =
  "M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27.68 0 1.36.09 2 .27 1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.013 8.013 0 0016 8c0-4.42-3.58-8-8-8z";

function Mark({
  name,
  label,
  d,
  evenodd = false,
  large = false,
}: {
  name: "Jira" | "GitHub";
  label: string;
  d: string;
  evenodd?: boolean;
  large?: boolean;
}) {
  // Large marks take their system's colour; the small grey ones stay quiet beside text.
  const size = large ? "size-4" : "size-3";
  const colour = large ? (name === "Jira" ? "text-remote" : "text-other") : "text-dim";
  return (
    <>
      {"\u2060"}
      <svg
        role="img"
        aria-label={label}
        viewBox="0 0 16 16"
        className={`ms-1 inline-block ${size} shrink-0 fill-current align-[-1px] ${colour}`}
      >
        <title>{label}</title>
        <path fillRule={evenodd ? "evenodd" : undefined} d={d} />
      </svg>
    </>
  );
}

/** A small mark that says which system a figure or item comes from. `labels` are the words said for each mark. */
export function SourceMark({
  from,
  large = false,
  labels = en.source,
}: {
  from: From;
  large?: boolean;
  labels?: { jira: string; github: string };
}) {
  // A browser may break before any icon even after a word joiner, so the marks are kept in one no-wrap span.
  return (
    <span className="whitespace-nowrap">
      {(from === "jira" || from === "both") && (
        <Mark name="Jira" label={labels.jira} d={JIRA} evenodd large={large} />
      )}
      {(from === "github" || from === "both") && <Mark name="GitHub" label={labels.github} d={GITHUB} large={large} />}
    </span>
  );
}

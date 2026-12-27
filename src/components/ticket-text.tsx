import { Fragment } from "react";

/**
 * Text with Jira keys in it. A key that has a link in `links` (upper-case key to URL) opens its ticket in a new tab;
 * every other part stays plain text. Without `links` the text is plain.
 */
export function TicketText({ text, links }: { text: string; links?: Record<string, string> }) {
  if (!links) return <>{text}</>;
  const parts = text.split(/([A-Za-z][A-Za-z0-9_]*-\d+)/);
  return (
    <>
      {parts.map((part, i) => {
        const upper = part.toUpperCase();
        if (!Object.hasOwn(links, upper)) return <Fragment key={i}>{part}</Fragment>;
        return (
          <a
            key={i}
            href={links[upper]}
            target="_blank"
            rel="noreferrer"
            className="font-medium underline underline-offset-2"
          >
            {part}
          </a>
        );
      })}
    </>
  );
}

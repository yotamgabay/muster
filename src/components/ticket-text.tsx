import { Fragment } from "react";

/**
 * Text with Jira keys in it. A key that has a link in `links` (upper-case key to URL) opens its ticket in a new tab;
 * every other part stays plain text. Without `links` the text is plain.
 */
export function TicketText({ text, links }: { text: string; links?: Record<string, string> }) {
  if (!links) return <>{text}</>;
  const parts = text.split(/([A-Za-z][A-Za-z0-9_]*-\d+)/);
  // Each part's start offset in `text` is unique and stable, so it serves as the key.
  const offsets: number[] = [];
  let offset = 0;
  for (const part of parts) {
    offsets.push(offset);
    offset += part.length;
  }
  return (
    <>
      {parts.map((part, n) => {
        const key = offsets[n];
        const upper = part.toUpperCase();
        if (!Object.hasOwn(links, upper)) return <Fragment key={key}>{part}</Fragment>;
        return (
          <a
            key={key}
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

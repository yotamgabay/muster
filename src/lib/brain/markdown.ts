/**
 * The Markdown file an approved note becomes in the brain repository. Pure: no I/O, no SQL.
 */

export type NoteFile = {
  /** Hex id of the note; the first 8 characters go into the file name. */
  uid: string;
  /** Local day, YYYY-MM-DD. */
  day: string;
  text: string;
  kind: "decision" | "fact";
  /** The meeting's title. */
  meeting: string;
  /** Shown speaker, or "unknown". */
  speaker: string;
  quote: string;
  /** m:ss, or "" when the transcript has no time. */
  time: string;
  /** File name (without folder) of the note this one replaces, or null. */
  replaces: string | null;
};

/** Seconds to m:ss, or "" when unknown. */
export function clock(at: number | null | undefined): string {
  if (at == null || !Number.isFinite(at) || at < 0) return "";
  const s = Math.floor(at);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

/** The file name without folder, e.g. 2026-12-29-ship-the-build-1a2b3c4d.md. */
export function fileName(n: Pick<NoteFile, "uid" | "day" | "text">): string {
  const slug = n.text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 50)
    .replace(/-+$/, "");
  const id = n.uid
    .replace(/[^0-9a-f]/gi, "")
    .slice(0, 8)
    .toLowerCase();
  return slug ? `${n.day}-${slug}-${id}.md` : `${n.day}-${id}.md`;
}

/** The repository path of the note. */
export function filePath(n: Pick<NoteFile, "uid" | "day" | "text">): string {
  return `notes/${fileName(n)}`;
}

/** Text safe inside [[ ]] links. */
const linkSafe = (s: string) => s.replace(/[[\]|#^/\\:]/g, "").trim();

export function render(n: NoteFile): string {
  const front = [
    "---",
    `date: ${JSON.stringify(n.day)}`,
    `meeting: ${JSON.stringify(n.meeting)}`,
    "status: accepted",
    `kind: ${JSON.stringify(n.kind)}`,
    `speaker: ${JSON.stringify(n.speaker)}`,
    `time: ${JSON.stringify(n.time)}`,
    `replaces: ${JSON.stringify(n.replaces ? n.replaces.replace(/\.md$/, "") : "")}`,
    "---",
  ];
  const body = [
    n.text,
    "",
    `> ${n.quote}`,
    "",
    `— ${n.speaker}${n.time ? `, ${n.time}` : ""}`,
    "",
    `Meeting: [[${linkSafe(`${n.day} ${n.meeting}`)}]]`,
  ];
  if (n.replaces) body.push(`Replaces: [[${n.replaces.replace(/\.md$/, "")}]]`);
  return `${front.join("\n")}\n\n${body.join("\n")}\n`;
}

/**
 * The old note's content once a newer note replaces it: its status becomes "replaced" and it links to the new file
 * once. Everything else stays as it was.
 */
export function markReplaced(oldContent: string, newName: string): string {
  const link = `Replaced by: [[${newName.replace(/\.md$/, "")}]]`;
  let out = oldContent.replace(/^status: accepted$/m, "status: replaced");
  if (out.includes(link)) return out;
  if (!out.endsWith("\n")) out += "\n";
  return `${out}\n${link}\n`;
}

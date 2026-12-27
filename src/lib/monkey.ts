import { SAMPLE_HREF } from "./sample-link";
import type { Sprint } from "./types";

export type Mood = "idle" | "alert" | "point" | "party" | "sleep" | "listening" | "thinking" | "talking";

/** The four pictures in public/shlomi. */
export type Pose = "happy" | "thinking" | "talking" | "sleeping";
export const POSES: Pose[] = ["happy", "thinking", "talking", "sleeping"];

export const MONKEY_COOKIE = "muster_monkey";
export const CHEERED_COOKIE = "muster_monkey_cheered";
/** A sprint closed this recently gets its cheer; older news does not. */
export const CHEER_DAYS = 14;
/** How long the wordless party of a clean sprint lasts. */
export const CHEER_PARTY_MS = 10_000;
/** While he talks, he alternates between the talking and the happy picture this often. */
export const BEAT_MS = 2400;
/** How long a nap lasts. */
export const NAP_MS = 8000;

export const isMuted = (value?: string): boolean => value === "muted";

/** A closed sprint that ended with all its committed work done. */
export type Cheer = { id: number; name: string };

const COOKIE_ATTRS = "path=/; max-age=34560000; samesite=lax";

/** The value of one cookie in a `document.cookie` string, or undefined. */
function readCookie(cookieHeader: string, name: string): string | undefined {
  const pair = cookieHeader
    .split(";")
    .map((c) => c.trim())
    .find((c) => c.startsWith(`${name}=`));
  return pair?.slice(name.length + 1);
}

/** Reads the mute from a `document.cookie` string. */
export function readMuted(cookieHeader: string): boolean {
  return isMuted(readCookie(cookieHeader, MONKEY_COOKIE));
}

export const monkeyCookie = (muted: boolean): string =>
  `${MONKEY_COOKIE}=${muted ? "muted" : "awake"}; ${COOKIE_ATTRS}`;

/** The id of the sprint already cheered for. Missing or junk reads as none. */
export function readCheered(cookieHeader: string): number | null {
  const value = readCookie(cookieHeader, CHEERED_COOKIE);
  return value !== undefined && /^\d+$/.test(value) ? Number(value) : null;
}
export const cheeredCookie = (id: number): string => `${CHEERED_COOKIE}=${id}; ${COOKIE_ATTRS}`;

/** The latest closed sprint, if it was clean and completed within CHEER_DAYS. */
export function cheerFor(sprints: Sprint[], now: Date): Cheer | null {
  let latest: Sprint | null = null;
  let at = Number.NEGATIVE_INFINITY;
  for (const s of sprints) {
    if (s.state !== "closed" || !s.completedAt) continue;
    const t = Date.parse(s.completedAt);
    if (Number.isFinite(t) && t > at) {
      at = t;
      latest = s;
    }
  }
  if (!latest?.clean) return null;
  if (now.getTime() - at > CHEER_DAYS * 24 * 60 * 60 * 1000) return null;
  return { id: latest.id, name: latest.name };
}

/** The top of the monkey, in pixels, so that he sits level with the middle of a target, inside the viewport. */
export function landingTop(target: { top: number; bottom: number }, viewportH: number, monkeyH: number): number {
  const top = (target.top + target.bottom) / 2 - monkeyH / 2;
  return Math.min(Math.max(top, 8), viewportH - monkeyH - 8);
}

/**
 * The keyframes of a flight from `fromDy` to `toDy` (pixels down from home). It arcs 24px to the left at the
 * middle, then squashes on landing and springs back. The last frame is at `toDy`.
 */
export function flightFrames(fromDy: number, toDy: number): { transform: string }[] {
  const mid = (fromDy + toDy) / 2;
  return [
    { transform: `translate(0px, ${fromDy}px)` },
    { transform: `translate(-24px, ${mid}px)` },
    { transform: `translate(0px, ${toDy}px)` },
    { transform: `translate(0px, ${toDy}px) scale(1.08, 0.9)` },
    { transform: `translate(0px, ${toDy}px)` },
  ];
}

/** The picture for a mood. `beat` alternates a talk between the talking and the happy picture. */
export function poseFor(mood: Mood, beat: boolean): Pose {
  if (mood === "sleep") return "sleeping";
  if (mood === "thinking") return "thinking";
  if (mood === "talking" || mood === "point") return beat ? "happy" : "talking";
  return "happy";
}

/** The next nap: between 45 and 90 seconds from now. */
export function nextNap(random: () => number): number {
  return 45000 + Math.floor(random() * 45001);
}

/** Clamps to ±limit. Zero is never -0, so a centred pointer gives no tilt at all. */
const clamp = (v: number, limit: number): number => Math.min(limit, Math.max(-limit, v)) || 0;

/** The tilt in degrees toward the pointer. dx and dy are the pointer minus his centre, in pixels. */
export function tiltFor(dx: number, dy: number): { x: number; y: number } {
  return { x: clamp(-dy / 40, 8), y: clamp(dx / 40, 10) };
}

/** The mood of the Ask Shlomi panel: asleep when muted, thinking while a question is answered, talking once answered. */
export function panelMood({
  muted,
  thinking,
  answered,
}: {
  muted: boolean;
  thinking: boolean;
  answered: boolean;
}): Mood {
  if (muted) return "sleep";
  if (thinking) return "thinking";
  if (answered) return "talking";
  return "idle";
}

/** What a page element looks like to the monkey: enough to find it and to measure it. */
export interface PageHit {
  getAttribute(name: string): string | null;
  textContent: string | null;
  closest(selector: string): PageHit | null;
  getBoundingClientRect(): { top: number; bottom: number };
}

/**
 * The element a heads-up talks about, inside `root`. First a link to its href (never the sample link, which
 * is shared by all sample items), else the first row whose text names its ref. A ref is never a prefix of a longer
 * one: ORB-54 does not match ORB-540. Matches inside the monkey itself are skipped.
 */
export function findTarget<T extends PageHit>(
  root: { querySelectorAll(selector: string): ArrayLike<T> },
  want: { href: string; ref: string },
): T | null {
  const outside = (el: PageHit) => el.closest("[data-shlomi]") === null;
  if (want.href !== "" && want.href !== SAMPLE_HREF) {
    const link = Array.from(root.querySelectorAll("a[href]")).find(
      (a) => outside(a) && a.getAttribute("href") === want.href,
    );
    if (link) return link;
  }
  if (want.ref === "") return null;
  const name = new RegExp(`${want.ref.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?!\\d)`);
  const row = Array.from(root.querySelectorAll("li, tr")).find((el) => outside(el) && name.test(el.textContent ?? ""));
  if (!row) return null;
  return (row.closest("li, tr") ?? row) as T;
}

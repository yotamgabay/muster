import { SAMPLE_HREF } from "./sample-link";
import type { Sprint } from "./types";

/** The monkey helper's drawing, copied from docs/monkey-design.md. */
export const MONKEY_SVG = `<svg class="m" viewBox="0 0 120 140" aria-hidden="true"><g class="all"><g class="tail" ><path d="M78 104C104 108 112 132 96 138C84 142 82 126 93 126" fill="none" stroke-linecap="round" stroke="#452514" stroke-width="10.2"/><path d="M78 104C104 108 112 132 96 138C84 142 82 126 93 126" fill="none" stroke-linecap="round" stroke="#8a5634" stroke-width="7"/></g><ellipse cx="60" cy="96" rx="25" ry="27" fill="#8a5634" stroke="#452514" stroke-width="1.6"/><ellipse cx="60" cy="101" rx="15" ry="18" fill="#f3d3ac"/><ellipse cx="45" cy="121" rx="12" ry="7" fill="#6f4228" stroke="#452514" stroke-width="1.6"/><ellipse cx="75" cy="121" rx="12" ry="7" fill="#6f4228" stroke="#452514" stroke-width="1.6"/><g class="head"><circle cx="24" cy="46" r="14" fill="#8a5634" stroke="#452514" stroke-width="1.6"/><circle cx="24" cy="46" r="7.5" fill="#f3d3ac" /><circle cx="96" cy="46" r="14" fill="#8a5634" stroke="#452514" stroke-width="1.6"/><circle cx="96" cy="46" r="7.5" fill="#f3d3ac" /><circle cx="60" cy="46" r="34" fill="#8a5634" stroke="#452514" stroke-width="1.6"/><path d="M54 13Q60 2 68 10Q62 9 63 14Z" fill="#8a5634" stroke="#452514" stroke-width="1.6" stroke-linejoin="round"/><path d="M60 31C52 20 32 25 35 43C36 49 37 50 36 56C35 72 48 77 60 77S85 72 84 56C83 50 84 49 85 43C88 25 68 20 60 31Z" fill="#f3d3ac"/><g class="eyes"><ellipse cx="49" cy="46" rx="5" ry="7" fill="#24160f"/><circle cx="51" cy="43" r="1.8" fill="#fff"/><ellipse cx="71" cy="46" rx="5" ry="7" fill="#24160f"/><circle cx="73" cy="43" r="1.8" fill="#fff"/></g><g class="shut" fill="none" stroke="#24160f" stroke-width="2.5" stroke-linecap="round"><path d="M43 47q6 5 12 0"/><path d="M65 47q6 5 12 0"/></g><g fill="#f19a85" opacity=".6"><ellipse cx="42" cy="58" rx="5" ry="3"/><ellipse cx="78" cy="58" rx="5" ry="3"/></g><circle cx="56.5" cy="57" r="1.4" fill="#6f4228"/><circle cx="63.5" cy="57" r="1.4" fill="#6f4228"/><path class="smile" d="M50 64q10 8 20 0" fill="none" stroke="#24160f" stroke-width="2.5" stroke-linecap="round"/><ellipse class="o" cx="60" cy="67" rx="4.5" ry="5" fill="#24160f"/><g class="grin"><path d="M48 62q12 18 24 0z" fill="#24160f"/><path d="M54 69q6 7 12 0q-6-4-12 0z" fill="#f07a6a"/></g></g><g class="armL"><g ><path d="M42 82Q28 92 30 108" fill="none" stroke-linecap="round" stroke="#452514" stroke-width="13.2"/><path d="M42 82Q28 92 30 108" fill="none" stroke-linecap="round" stroke="#8a5634" stroke-width="10"/></g><circle cx="30" cy="109" r="7" fill="#f3d3ac" stroke="#452514" stroke-width="1.6"/></g><g class="armR"><g ><path d="M78 82Q92 92 90 108" fill="none" stroke-linecap="round" stroke="#452514" stroke-width="13.2"/><path d="M78 82Q92 92 90 108" fill="none" stroke-linecap="round" stroke="#8a5634" stroke-width="10"/></g><circle cx="90" cy="109" r="7" fill="#f3d3ac" stroke="#452514" stroke-width="1.6"/><g class="banana"><path d="M86 106Q104 112 106 92Q98 104 88 100Z" fill="#ffd23f" stroke="#452514" stroke-width="1.6" stroke-linejoin="round"/></g></g><g transform="translate(-17 -6)"><g class="bang"><circle cx="119" cy="20" r="12" fill="#f97316" stroke="#fff" stroke-width="2.5"/><rect x="117.2" y="12" width="3.6" height="10" rx="1.8" fill="#fff"/><circle cx="119" cy="26" r="2.2" fill="#fff"/></g></g><g transform="translate(-14 -6)" fill="#0f6f68" font-weight="800" font-family="system-ui"><text class="z" x="110" y="30" font-size="16">z</text><text class="z z2" x="121" y="18" font-size="22">Z</text></g><g transform="scale(.86 1)"><g class="confetti"><rect x="8" y="8" width="5" height="9" rx="1" fill="#f97316"/><rect x="34" y="-2" width="5" height="9" rx="1" fill="#0f6f68"/><rect x="68" y="-12" width="5" height="9" rx="1" fill="#2b57b8"/><rect x="98" y="-2" width="5" height="9" rx="1" fill="#ffd23f"/><rect x="128" y="10" width="5" height="9" rx="1" fill="#c2410c"/><rect x="16" y="28" width="5" height="9" rx="1" fill="#6d3fa6"/></g></g></g></svg>`;

export type Mood = "idle" | "alert" | "point" | "party" | "sleep" | "listening";

export const MONKEY_COOKIE = "muster_monkey";
export const CHEERED_COOKIE = "muster_monkey_cheered";
/** A sprint closed this recently gets its cheer; older news does not. */
export const CHEER_DAYS = 14;
/** How long the wordless party of a clean sprint lasts. */
export const CHEER_PARTY_MS = 10_000;
/** How long an idle antic lasts. */
export const ANTIC_MS = 3000;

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

export type Antic = "scratch" | "banana";

/** The next idle antic: one of two, between 20 and 45 seconds from now. */
export function nextAntic(random: () => number): { kind: Antic; delayMs: number } {
  return {
    kind: random() < 0.5 ? "scratch" : "banana",
    delayMs: 20000 + Math.floor(random() * 25001),
  };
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

/** The monkey helper's drawing, copied from docs/monkey-design.md. */
export const MONKEY_SVG = `<svg class="m" viewBox="0 0 120 140" aria-hidden="true"><g class="all"><g class="tail" ><path d="M78 104C104 108 112 132 96 138C84 142 82 126 93 126" fill="none" stroke-linecap="round" stroke="#452514" stroke-width="10.2"/><path d="M78 104C104 108 112 132 96 138C84 142 82 126 93 126" fill="none" stroke-linecap="round" stroke="#8a5634" stroke-width="7"/></g><ellipse cx="60" cy="96" rx="25" ry="27" fill="#8a5634" stroke="#452514" stroke-width="1.6"/><ellipse cx="60" cy="101" rx="15" ry="18" fill="#f3d3ac"/><ellipse cx="45" cy="121" rx="12" ry="7" fill="#6f4228" stroke="#452514" stroke-width="1.6"/><ellipse cx="75" cy="121" rx="12" ry="7" fill="#6f4228" stroke="#452514" stroke-width="1.6"/><g class="head"><circle cx="24" cy="46" r="14" fill="#8a5634" stroke="#452514" stroke-width="1.6"/><circle cx="24" cy="46" r="7.5" fill="#f3d3ac" /><circle cx="96" cy="46" r="14" fill="#8a5634" stroke="#452514" stroke-width="1.6"/><circle cx="96" cy="46" r="7.5" fill="#f3d3ac" /><circle cx="60" cy="46" r="34" fill="#8a5634" stroke="#452514" stroke-width="1.6"/><path d="M54 13Q60 2 68 10Q62 9 63 14Z" fill="#8a5634" stroke="#452514" stroke-width="1.6" stroke-linejoin="round"/><path d="M60 31C52 20 32 25 35 43C36 49 37 50 36 56C35 72 48 77 60 77S85 72 84 56C83 50 84 49 85 43C88 25 68 20 60 31Z" fill="#f3d3ac"/><g class="eyes"><ellipse cx="49" cy="46" rx="5" ry="7" fill="#24160f"/><circle cx="51" cy="43" r="1.8" fill="#fff"/><ellipse cx="71" cy="46" rx="5" ry="7" fill="#24160f"/><circle cx="73" cy="43" r="1.8" fill="#fff"/></g><g class="shut" fill="none" stroke="#24160f" stroke-width="2.5" stroke-linecap="round"><path d="M43 47q6 5 12 0"/><path d="M65 47q6 5 12 0"/></g><g fill="#f19a85" opacity=".6"><ellipse cx="42" cy="58" rx="5" ry="3"/><ellipse cx="78" cy="58" rx="5" ry="3"/></g><circle cx="56.5" cy="57" r="1.4" fill="#6f4228"/><circle cx="63.5" cy="57" r="1.4" fill="#6f4228"/><path class="smile" d="M50 64q10 8 20 0" fill="none" stroke="#24160f" stroke-width="2.5" stroke-linecap="round"/><ellipse class="o" cx="60" cy="67" rx="4.5" ry="5" fill="#24160f"/><g class="grin"><path d="M48 62q12 18 24 0z" fill="#24160f"/><path d="M54 69q6 7 12 0q-6-4-12 0z" fill="#f07a6a"/></g></g><g class="armL"><g ><path d="M42 82Q28 92 30 108" fill="none" stroke-linecap="round" stroke="#452514" stroke-width="13.2"/><path d="M42 82Q28 92 30 108" fill="none" stroke-linecap="round" stroke="#8a5634" stroke-width="10"/></g><circle cx="30" cy="109" r="7" fill="#f3d3ac" stroke="#452514" stroke-width="1.6"/></g><g class="armR"><g ><path d="M78 82Q92 92 90 108" fill="none" stroke-linecap="round" stroke="#452514" stroke-width="13.2"/><path d="M78 82Q92 92 90 108" fill="none" stroke-linecap="round" stroke="#8a5634" stroke-width="10"/></g><circle cx="90" cy="109" r="7" fill="#f3d3ac" stroke="#452514" stroke-width="1.6"/><g class="banana"><path d="M86 106Q104 112 106 92Q98 104 88 100Z" fill="#ffd23f" stroke="#452514" stroke-width="1.6" stroke-linejoin="round"/></g></g><g transform="translate(-17 -6)"><g class="bang"><circle cx="119" cy="20" r="12" fill="#f97316" stroke="#fff" stroke-width="2.5"/><rect x="117.2" y="12" width="3.6" height="10" rx="1.8" fill="#fff"/><circle cx="119" cy="26" r="2.2" fill="#fff"/></g></g><g transform="translate(-14 -6)" fill="#0f6f68" font-weight="800" font-family="system-ui"><text class="z" x="110" y="30" font-size="16">z</text><text class="z z2" x="121" y="18" font-size="22">Z</text></g><g transform="scale(.86 1)"><g class="confetti"><rect x="8" y="8" width="5" height="9" rx="1" fill="#f97316"/><rect x="34" y="-2" width="5" height="9" rx="1" fill="#0f6f68"/><rect x="68" y="-12" width="5" height="9" rx="1" fill="#2b57b8"/><rect x="98" y="-2" width="5" height="9" rx="1" fill="#ffd23f"/><rect x="128" y="10" width="5" height="9" rx="1" fill="#c2410c"/><rect x="16" y="28" width="5" height="9" rx="1" fill="#6d3fa6"/></g></g></g></svg>`;

export type Mood = "idle" | "alert" | "point" | "party" | "sleep";

export const MONKEY_COOKIE = "muster_monkey";
/** How long the monkey moves after something changes. */
export const MOVE_MS = 5000;

export const isMuted = (value?: string): boolean => value === "muted";

/** Reads the mute from a `document.cookie` string. */
export function readMuted(cookieHeader: string): boolean {
  const pair = cookieHeader
    .split(";")
    .map((c) => c.trim())
    .find((c) => c.startsWith(`${MONKEY_COOKIE}=`));
  return isMuted(pair?.slice(MONKEY_COOKIE.length + 1));
}

export const monkeyCookie = (muted: boolean): string =>
  `${MONKEY_COOKIE}=${muted ? "muted" : "awake"}; path=/; max-age=34560000; samesite=lax`;

type MovingDoc = {
  hidden: boolean;
  addEventListener(type: "visibilitychange", listener: () => void): void;
  removeEventListener(type: "visibilitychange", listener: () => void): void;
};

/**
 * Starts a movement that lasts `ms`, or stops early when the page gets hidden.
 * A hidden page never starts one. Returns the cleanup, which stops it.
 */
export function startMoving(doc: MovingDoc, set: (moving: boolean) => void, ms: number): () => void {
  if (doc.hidden) {
    set(false);
    return () => {};
  }
  set(true);
  let timer: ReturnType<typeof setTimeout> | undefined;
  const stop = () => {
    clearTimeout(timer);
    doc.removeEventListener("visibilitychange", onChange);
    set(false);
  };
  const onChange = () => {
    if (doc.hidden) stop();
  };
  timer = setTimeout(stop, ms);
  doc.addEventListener("visibilitychange", onChange);
  return stop;
}

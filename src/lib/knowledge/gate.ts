/**
 * When the microphone may listen. Pure: the browser reads its state and passes it in. Any single reason to stop wins.
 */
export type Gate = {
  /** The lead turned listening on. */
  on: boolean;
  /** Paused from the overlay or the top bar. */
  paused: boolean;
  /** On charge. A computer without a battery counts as charging. */
  charging: boolean;
  /** No keyboard or mouse for a while. */
  idle: boolean;
  screen: "unlocked" | "locked";
  /** A meeting is being recorded: the microphone belongs to it. */
  recording: boolean;
  /** The floating overlay is open: no overlay, no listening. */
  overlay: boolean;
  /** Sample data never listens. */
  demo: boolean;
};

export function mayListen(g: Gate): boolean {
  return (
    g.on &&
    !g.paused &&
    g.charging &&
    !g.idle &&
    g.screen === "unlocked" &&
    !g.recording &&
    g.overlay &&
    !g.demo
  );
}

/** The browser features listening needs. Without all three, the switch is disabled. */
export const NEEDED = ["documentPictureInPicture", "getBattery", "IdleDetector"] as const;

export function supported(env: object): boolean {
  return NEEDED.every((name) => name in env);
}

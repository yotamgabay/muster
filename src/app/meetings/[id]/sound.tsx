"use client";
import { useEffect, useRef } from "react";

/**
 * The player, and every button on the page with data-at="seconds". One listener serves hundreds of lines.
 * data-for="seconds" stops again after that long. The button that plays gets data-on, and the line of the
 * transcript that is being heard gets data-now.
 */
export function Sound({ meetingId, controls = true }: { meetingId: number; controls?: boolean }) {
  const player = useRef<HTMLAudioElement>(null);
  useEffect(() => {
    let end = Number.POSITIVE_INFINITY;
    let on: HTMLElement | null = null;
    let line: HTMLElement | null = null;
    const audio = player.current;
    if (!audio) return;
    const off = () => {
      on?.removeAttribute("data-on");
      on = null;
    };
    // A pause, or a jump from the timeline, ends any stretch that was set to stop by itself.
    const stop = () => {
      end = Number.POSITIVE_INFINITY;
      off();
    };
    const click = (e: MouseEvent) => {
      const b = (e.target as Element).closest<HTMLElement>("button[data-at]");
      if (!b) return;
      if (b === on) return audio.pause();
      off();
      on = b;
      b.setAttribute("data-on", "");
      const at = Number(b.dataset.at);
      end = b.dataset.for ? at + Number(b.dataset.for) : Number.POSITIVE_INFINITY;
      audio.currentTime = at;
      audio.play().catch(off);
    };
    const tick = () => {
      let now: HTMLElement | null = null;
      for (const l of document.querySelectorAll<HTMLElement>("#transcript > [data-from]")) {
        if (Number(l.dataset.from) > audio.currentTime + 0.05) break;
        now = l;
      }
      if (now !== line) {
        line?.removeAttribute("data-now");
        now?.setAttribute("data-now", "");
        line = now;
      }
      if (audio.currentTime < end) return;
      audio.pause();
      end = Number.POSITIVE_INFINITY;
    };
    document.addEventListener("click", click);
    audio.addEventListener("timeupdate", tick);
    audio.addEventListener("pause", stop);
    audio.addEventListener("muster:seek", stop);
    return () => {
      document.removeEventListener("click", click);
      audio.removeEventListener("timeupdate", tick);
      audio.removeEventListener("pause", stop);
      audio.removeEventListener("muster:seek", stop);
    };
  }, []);
  return (
    // biome-ignore lint/a11y/useMediaCaption: the transcript below is the caption
    <audio
      ref={player}
      id="sound"
      // Without its own controls the player is not shown: the timeline has the controls.
      controls={controls}
      preload="metadata"
      src={`/api/sound/${meetingId}`}
      className="h-10 w-full min-w-0 sm:w-80"
    />
  );
}

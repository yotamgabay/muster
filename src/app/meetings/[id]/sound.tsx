"use client";
import { useEffect, useRef, useState, useTransition } from "react";
import { removeSound } from "../actions";

/**
 * The player, and every button on the page with data-at="seconds". One listener serves hundreds of lines.
 * data-for="seconds" stops again after that long.
 */
export function Sound({ meetingId }: { meetingId: number }) {
  const player = useRef<HTMLAudioElement>(null);
  const [asking, setAsking] = useState(false);
  const [busy, start] = useTransition();
  useEffect(() => {
    let end = Number.POSITIVE_INFINITY;
    const audio = player.current;
    const click = (e: MouseEvent) => {
      const b = (e.target as Element).closest<HTMLElement>("button[data-at]");
      if (!b || !audio) return;
      const at = Number(b.dataset.at);
      const within = !audio.paused && audio.currentTime >= at && audio.currentTime < at + 1.5;
      if (within) return audio.pause();
      end = b.dataset.for ? at + Number(b.dataset.for) : Number.POSITIVE_INFINITY;
      audio.currentTime = at;
      void audio.play();
    };
    const tick = () => {
      if (!audio || audio.currentTime < end) return;
      audio.pause();
      end = Number.POSITIVE_INFINITY;
    };
    document.addEventListener("click", click);
    audio?.addEventListener("timeupdate", tick);
    return () => {
      document.removeEventListener("click", click);
      audio?.removeEventListener("timeupdate", tick);
    };
  }, []);
  return (
    <div className="mb-4 flex flex-wrap items-center gap-3">
      {/* biome-ignore lint/a11y/useMediaCaption: the transcript below is the caption */}
      <audio
        ref={player}
        controls
        preload="metadata"
        src={`/api/sound/${meetingId}`}
        className="h-10 w-full max-w-md"
      />
      <button
        type="button"
        disabled={busy}
        onClick={() =>
          asking
            ? start(async () => {
                await removeSound(meetingId).catch(() => null);
              })
            : setAsking(true)
        }
        className="text-sm underline underline-offset-2"
      >
        {asking ? "Yes, delete the recording and keep the text" : "Delete the recording"}
      </button>
    </div>
  );
}

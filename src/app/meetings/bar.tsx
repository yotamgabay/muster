/** How far a job is. Drawn by hand, because every browser colours its own progress bar differently. */
export function Bar({ share, label }: { share: number; label: string }) {
  const percent = Math.round(Math.max(0, Math.min(1, share)) * 100);
  return (
    <div
      role="progressbar"
      aria-label={label}
      aria-valuenow={percent}
      aria-valuemin={0}
      aria-valuemax={100}
      className="my-3 h-2 overflow-hidden rounded-full bg-track"
    >
      <div
        className="h-full rounded-full bg-brand transition-[width] duration-500 motion-reduce:transition-none"
        style={{ width: `${Math.max(2, percent)}%` }}
      />
    </div>
  );
}
export function Check({ className = "" }: { className?: string }) {
  return (
    <svg
      aria-hidden
      viewBox="0 0 12 12"
      className={`size-3 shrink-0 fill-none stroke-current stroke-2 [stroke-linecap:round] [stroke-linejoin:round] ${className}`}
    >
      <path d="M2 6.500 4.800 9.300 10 3.200" />
    </svg>
  );
}

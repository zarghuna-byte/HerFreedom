/**
 * A small route: solid as far as the data goes, dotted where there is none.
 * Decoration only, so always put the same fact in words beside it.
 */
export function CoverageLine({ coverage, className = "" }: { coverage: number; className?: string }) {
  const end = 5 + 46 * Math.min(Math.max(coverage, 0), 1);
  return (
    <svg
      viewBox="0 0 60 10"
      className={`h-2.5 w-15 shrink-0 ${className}`}
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      aria-hidden="true"
    >
      <path d="M11 5H51.5" strokeDasharray="0 5" />
      {coverage > 0 && <path d={`M5 5H${end}`} strokeWidth="3" />}
      <circle cx="4" cy="5" r="2.5" fill={coverage > 0 ? "currentColor" : "none"} />
      <circle cx="56" cy="5" r="2.5" fill={coverage >= 1 ? "currentColor" : "none"} />
    </svg>
  );
}

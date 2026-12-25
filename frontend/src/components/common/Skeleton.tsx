type SkeletonProps = {
  /** Read out to screen readers, for example "Loading nearby places". */
  label?: string;
  lines?: number;
  className?: string;
};

/** Holds the place of content that is still loading. Use one for each area, not one for each line. */
export function Skeleton({ label = "Loading", lines = 3, className = "" }: SkeletonProps) {
  return (
    <div role="status" className={`space-y-3 ${className}`}>
      <span className="sr-only">{label}</span>
      {Array.from({ length: lines }, (_, line) => (
        <div key={line} className="h-4 animate-pulse rounded-badge bg-blush last:w-2/3" />
      ))}
    </div>
  );
}

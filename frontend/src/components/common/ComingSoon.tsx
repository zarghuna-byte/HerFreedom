import { EmptyState } from "./EmptyState";

/** Stands in for a page that is not built yet. It never shows sample content. */
export function ComingSoon({ title }: { title: string }) {
  return (
    <>
      <h1 className="text-3xl sm:text-4xl">{title}</h1>
      <EmptyState title="Coming in this build" />
    </>
  );
}

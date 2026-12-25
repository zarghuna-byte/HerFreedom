import { type ReactNode, useId } from "react";

type SectionProps = {
  title: string;
  /** Without an `id`, nothing links here. */
  id?: string;
  /** The background. */
  className: string;
  children: (heading: ReactNode) => ReactNode;
};

/** Moves the focus to the heading of a section, so that the next Tab starts there. Scrolling is up to the caller. */
export function focusSection(id: string) {
  document.getElementById(`${id}-title`)?.focus({ preventScroll: true });
  return document.getElementById(id);
}

/** One band of the page. Each section places its own heading. */
export function Section({ title, id, className, children }: SectionProps) {
  const ownId = useId();
  const headingId = id ? `${id}-title` : ownId;
  return (
    <section id={id} aria-labelledby={headingId} className={className}>
      {/* wrap-anywhere: with very large text on a small phone, a long word breaks instead of being cut off. */}
      <div className="mx-auto max-w-6xl wrap-anywhere px-4 py-16 sm:px-6 sm:py-20 lg:px-10 lg:py-28">
        {children(
          <h2
            id={headingId}
            tabIndex={id ? -1 : undefined} // a link moves the focus here
            className="text-[clamp(1.875rem,1.4rem+2vw,3rem)] leading-[1.08]! tracking-tight outline-none"
          >
            {title}
          </h2>,
        )}
      </div>
    </section>
  );
}

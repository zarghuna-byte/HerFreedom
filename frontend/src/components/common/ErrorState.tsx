import { useLayoutEffect, useRef } from "react";

import { Button } from "./Button";
import { Icon } from "./Icon";

type ErrorStateProps = {
  title?: string;
  /** Plain English. The message of an `ApiError` can be used as it is. */
  message?: string;
  /** Leave it out when trying again cannot help. */
  onRetry?: () => void;
};

/** Something could not be loaded. Amber, because red is kept for urgent warnings. */
export function ErrorState({
  title = "This did not load",
  message = "Something went wrong. Please try again.",
  onRetry,
}: ErrorStateProps) {
  return (
    <div className="flex flex-col items-start gap-4 rounded-card bg-amber-soft p-5 text-amber">
      <div role="alert" className="flex gap-3">
        <Icon name="alert" className="mt-0.5" />
        <div>
          <p className="font-semibold">{title}</p>
          <p>{message}</p>
        </div>
      </div>
      {onRetry && <TryAgain onClick={onRetry} />}
    </div>
  );
}

/**
 * This button goes away when the part loads again: because she pressed it, or because the page asked by itself. When it
 * had the focus, the heading above it gets the focus. So a screen reader says which part it is, and the part itself
 * says that it loads. A page needs to do nothing. A focus that is somewhere else is never moved.
 */
export function TryAgain({ onClick, className }: { onClick: () => void; className?: string }) {
  const button = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => {
    const here = button.current!;
    return () => {
      if (document.activeElement !== here) return; // it is still on the page now
      const above = [...document.querySelectorAll<HTMLElement>("h1, h2, h3")].filter(
        (heading) => heading.compareDocumentPosition(here) & Node.DOCUMENT_POSITION_FOLLOWING,
      );
      // Later, because the page can know a better place, such as the words that her session is over.
      setTimeout(() => {
        for (const heading of above.reverse()) {
          if (document.activeElement !== document.body) return;
          heading.tabIndex = -1;
          heading.classList.add("outline-none"); // she cannot use it, so it shows no ring
          heading.focus({ preventScroll: true }); // does nothing when the heading is gone or hidden
        }
      });
    };
  }, []);
  return (
    <Button ref={button} variant="secondary" className={className} onClick={onClick}>
      Try again
    </Button>
  );
}

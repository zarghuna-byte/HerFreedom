import { type RefObject, useLayoutEffect } from "react";

/**
 * For a button that goes away by itself when the page loads again. When it had the focus, the heading above it gets
 * the focus. So a screen reader says which part of the page it is. A focus that is somewhere else is never moved.
 */
export function useFocusAbove(button: RefObject<HTMLButtonElement | null>) {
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
  }, [button]);
}

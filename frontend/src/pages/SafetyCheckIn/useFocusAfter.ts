import { type RefObject, useEffect, useRef } from "react";

/**
 * When `view` changes, the button that she pressed can be gone, and the focus with it. It then goes to `heading`.
 * `undefined` means that nothing was shown yet.
 */
export function useFocusAfter(view: string | undefined, heading: RefObject<HTMLElement | null>) {
  const shown = useRef(view);
  useEffect(() => {
    const before = shown.current;
    shown.current = view;
    if (before === undefined || before === view) return;
    if (document.activeElement === document.body) heading.current?.focus();
  }, [view, heading]);
}

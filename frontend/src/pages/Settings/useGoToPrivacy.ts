import { useEffect, useRef } from "react";
import { useLocation } from "react-router";

/**
 * Makes `/app/settings#privacy` go to the privacy section and focus its heading, also when it is the first
 * page that she opens. `above` is anything that changes when the content above the section does.
 */
export function useGoToPrivacy(above: unknown) {
  const { hash, key } = useLocation();
  const stoppedAt = useRef<number>(undefined);

  useEffect(() => {
    if (hash !== "#privacy") return void (stoppedAt.current = undefined);
    document.getElementById("privacy")?.scrollIntoView();
    document.getElementById("privacy-title")?.focus({ preventScroll: true });
    stoppedAt.current = window.scrollY;
  }, [hash, key]);

  useEffect(() => {
    // New content has pushed the section down. When she has scrolled since, the page stays where it is.
    if (stoppedAt.current !== window.scrollY) return;
    document.getElementById("privacy")?.scrollIntoView();
    stoppedAt.current = window.scrollY;
  }, [above]);
}

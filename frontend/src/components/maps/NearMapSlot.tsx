import { type ReactNode, type RefObject, useEffect, useId, useRef, useState } from "react";

import { InPlaceOfMap, MapSlot } from "./MapSlot";

type NearMapSlotProps = {
  /** The id of the heading of the map. Leave it out when a section around the map has that name already. */
  labelledBy?: string;
  /** The height of the map, the same as for `MapSlot`. */
  className: string;
  /** A map made with `lazyMap`. */
  children: ReactNode;
};

/** A `MapSlot` for a map far down a page. The map loads when it comes near the screen. */
export function NearMapSlot({ labelledBy, className, children }: NearMapSlotProps) {
  const place = useRef<HTMLDivElement>(null);
  const isNear = useNearScreen(place);
  const waiting = useId();
  const name = labelledBy ?? (isNear ? undefined : waiting);
  return (
    // Tab stops here until the map is there. It would go past it if there were nothing to stop at.
    // hyphens-manual: the lines under the map name a server, and a hyphen would look like a part of the name.
    <div
      ref={place}
      role={name && "group"}
      aria-labelledby={name}
      tabIndex={isNear ? -1 : 0}
      className="hyphens-manual"
    >
      {isNear ? (
        <MapSlot className={className}>{children}</MapSlot>
      ) : (
        <InPlaceOfMap>
          <p id={waiting} className={`max-h-(--free-height) rounded-card border border-rose bg-white p-5 ${className}`}>
            The map loads when this part of the page is on the screen.
          </p>
        </InPlaceOfMap>
      )}
    </div>
  );
}

/**
 * True from the moment the element is close to the screen. Its pictures come from another server, which then sees the
 * address of the reader, so somebody who never comes to the map does not ask for them. A browser that cannot tell
 * where the element is gets the map at once.
 */
function useNearScreen(element: RefObject<HTMLElement | null>): boolean {
  const [isNear, setIsNear] = useState(() => !("IntersectionObserver" in window));
  useEffect(() => {
    if (isNear) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some(({ isIntersecting }) => isIntersecting)) setIsNear(true);
      },
      { rootMargin: "200px" },
    );
    observer.observe(element.current!);
    return () => observer.disconnect();
  }, [element, isNear]);
  return isNear;
}

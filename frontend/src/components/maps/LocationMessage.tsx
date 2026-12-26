import type { ReactNode } from "react";

import { useEarlierTime } from "../../hooks/useEarlierTime";
import type { Location, LocationStatus } from "../../hooks/useLocation";
import { distance } from "../../services/area";

/** So far off that the distances to places and the pin on the map can mislead. */
export const isRough = (accuracy: number | null) => accuracy !== null && accuracy > 500;

const TEXT: Record<LocationStatus, string> = {
  idle: "",
  asking: "Your browser may ask for your permission.",
  ok: "Your position was found.",
  denied:
    "Your browser does not share your position with SheRoute. To use your position, allow it in the settings of your " +
    "browser and try again.",
  unavailable: "Your position could not be found, or it took too long. You can try again.",
  outside_area:
    "You seem to be outside Peshawar, and SheRoute only has information for Peshawar. Your position was not kept.",
};

type LocationMessageProps = {
  /** What `useLocation` returns. */
  location: Location;
  /** What she can do instead, in full sentences. Shown when there is no position, or only a rough one. */
  children?: ReactNode;
};

/**
 * What became of a press on "Use my location". Keep it on the page from the start, so that screen readers notice
 * the change. What the position is used for, and whether it is saved, is for the page to say, before the press.
 */
export function LocationMessage({ location: { status, accuracy, foundAt }, children }: LocationMessageProps) {
  const earlier = useEarlierTime(foundAt);
  const rough = isRough(accuracy);
  const isWarning = rough || status === "denied" || status === "unavailable" || status === "outside_area";
  return (
    <div role="status" className="mt-2 text-sm empty:mt-0">
      {earlier ? (
        <p className="rounded-control bg-amber-soft px-4 py-3 text-amber">
          {`Your position was found at ${earlier}, ${rough ? `but only to about ${distance(accuracy!)}, ` : ""}`}
          and you may be somewhere else now. Press “Use my location” to look again.
          {rough && <> {children}</>}
        </p>
      ) : isWarning ? (
        <p className="rounded-control bg-amber-soft px-4 py-3 text-amber">
          {rough ? `Your device knows your position only to about ${distance(accuracy!)}.` : TEXT[status]} {children}
        </p>
      ) : (
        TEXT[status] && <p>{TEXT[status]}</p>
      )}
    </div>
  );
}

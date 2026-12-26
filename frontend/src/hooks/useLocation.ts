import { useCallback, useEffect, useRef, useState } from "react";

import { isInside, PESHAWAR, type Point } from "../services/area";

export type LocationStatus = "idle" | "asking" | "ok" | "denied" | "unavailable" | "outside_area";

/**
 * `point`, `accuracy` and `foundAt` are null unless `status` is "ok". So they also go away while the browser is asked
 * again, and a page that wants to keep an earlier position keeps it itself, under its own name.
 */
export type Location = {
  /** Kept in memory only. Never put it in an address, in storage or in a log. */
  point: Point | null;
  /** How exact `point` is, in metres. A computer without GPS can be wrong by many kilometres. */
  accuracy: number | null;
  /** When `point` came, on the clock of this device. For `useEarlierTime`, because it does not stay her position. */
  foundAt: number | null;
  status: LocationStatus;
};

/** Before the first press. */
export const NOT_ASKED: Location = { point: null, accuracy: null, foundAt: null, status: "idle" };

const BROWSER_LIMIT_MS = 15_000;
const LIMIT_MS = 45_000;

/**
 * The position of the user. The browser is asked only when `request` is called, and it can be called again
 * at any time. `request` returns nothing: wait for the status "ok" before you send `point`.
 * Not the `useLocation` of React Router, which is about the address of the page.
 */
export function useLocation(): Location & { request: () => void } {
  const [location, setLocation] = useState(NOT_ASKED);
  const stop = useRef(() => {}); // from here on, the answer to the last request is ignored

  useEffect(() => () => stop.current(), []);

  const request = useCallback(() => {
    stop.current();
    let waiting = true;
    stop.current = () => {
      waiting = false;
      clearTimeout(timer);
    };
    const finish = (status: LocationStatus, point: Point | null = null, accuracy: number | null = null) => {
      if (!waiting) return;
      stop.current();
      setLocation({ point, accuracy, foundAt: point && Date.now(), status });
    };
    // The browser does not count the time while its question is open, and some never answer
    // when the user closes the question.
    const timer = setTimeout(() => finish("unavailable"), LIMIT_MS);

    if (!navigator.geolocation) return finish("unavailable");
    setLocation({ ...NOT_ASKED, status: "asking" });
    navigator.geolocation.getCurrentPosition(
      ({ coords }) => {
        const point = { lat: coords.latitude, lon: coords.longitude };
        if (isInside(point, PESHAWAR)) finish("ok", point, coords.accuracy);
        else finish("outside_area"); // checked here, so this position is never sent
      },
      (error) => finish(error.code === error.PERMISSION_DENIED ? "denied" : "unavailable"),
      { enableHighAccuracy: true, timeout: BROWSER_LIMIT_MS, maximumAge: 60_000 },
    );
  }, []);

  return { ...location, request };
}

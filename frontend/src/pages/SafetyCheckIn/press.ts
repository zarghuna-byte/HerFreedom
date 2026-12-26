import { useSyncExternalStore } from "react";

/** The button that she pressed to end a link. "Make a new link" first stops the old one. */
export type Press = "stop" | "new link";

/**
 * From that press on, no position is asked for or sent, also when the request fails, until the link is known to be
 * gone. She may be cutting somebody off, so the press is kept in the browser: it outlives a reload and counts in every
 * tab. Each trip has its own entry, so nobody else who signs in here can change hers. There is nothing in it but the
 * id of the trip and the button.
 */
const keyOf = (tripId: string) => `sheroute.press.${tripId}`;

/** For a browser that refuses to store anything. This tab knows it all the same, until it is loaded again. */
const notStored = new Map<string, Press>();
const listeners = new Set<() => void>();

/** What counts right now, also when another tab has changed it. */
export function readPress(tripId: string): Press | null {
  try {
    return notStored.get(tripId) ?? (localStorage.getItem(keyOf(tripId)) as Press | null);
  } catch {
    return null;
  }
}

/** The ids of the trips that have a press right now. */
export function pressedTrips(): string[] {
  const start = keyOf("");
  let stored: string[] = [];
  try {
    stored = Object.keys(localStorage).filter((key) => key.startsWith(start));
  } catch {
    // Then there is nothing in it.
  }
  return [...notStored.keys(), ...stored.map((key) => key.slice(start.length))];
}

/** Call it before the request goes out. */
export function keepPress(tripId: string, press: Press) {
  notStored.delete(tripId);
  try {
    localStorage.setItem(keyOf(tripId), press);
  } catch {
    notStored.set(tripId, press);
  }
  for (const listener of listeners) listener();
}

/**
 * Call it with the id from an answer that shows that the link of that trip is gone. The answer must be newer than the
 * press, because a press can be about a newer link. "No open trip" does not show it:
 * someone else can have signed in in another tab, and then the answer is about that person.
 */
export function forgetPress(tripId: string) {
  notStored.delete(tripId);
  try {
    localStorage.removeItem(keyOf(tripId));
  } catch {
    // Then there is nothing in it.
  }
  for (const listener of listeners) listener();
}

export const usePress = (tripId: string) => useSyncExternalStore(subscribe, () => readPress(tripId));

function subscribe(listener: () => void) {
  listeners.add(listener);
  window.addEventListener("storage", listener); // another tab has changed it
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", listener);
  };
}

import { type QueryClient, useQueryClient } from "@tanstack/react-query";
import { useCallback, useLayoutEffect, useSyncExternalStore } from "react";

import { onPersonChange } from "../../hooks/useMe";
import type { Point } from "../../services/area";
import { type Contact, type Trip, tripKey } from "./trip";

export type Destination = Point & { name: string };

/** The form as she filled it in. */
export type Draft = {
  /** The text of the place field. */
  search: string;
  destination: Destination | null;
  /** "18:30", as she typed it, and the moment that it meant at that time. */
  time: string;
  arrival: number | null;
  contactId: string;
  share: boolean;
  shareLocation: boolean;
  simulatedAlert: boolean;
};

export const EMPTY_DRAFT: Draft = {
  search: "",
  destination: null,
  time: "",
  arrival: null,
  contactId: "",
  share: false,
  shareLocation: false,
  simulatedAlert: false,
};

/** The address of a link. The server gives it once, and `since` shows whether it is still the present link. */
export type Link = { tripId: string; since: string | null; url: string };

type Kept = {
  accountId: string | null;
  draft: Draft;
  link: Link | null;
  /** The last answer about her trip, and when it came. Shown again when the session has ended. */
  known: { trip: Trip | null; at: number } | null;
  contacts: Contact[] | undefined;
  /**
   * She pressed "Stop sharing" for this trip, or "Make a new link", which first stops the old one. From then on no
   * position is asked for or sent, also when the request fails, until the link is gone or she has a new one. Each
   * press is another object.
   */
  stopped: { tripId: string; forNewLink?: boolean } | null;
  /** From SafeRoute, brought by a guest who is signing in. */
  brought: Destination | null;
};

const NOTHING: Kept = {
  accountId: null,
  draft: EMPTY_DRAFT,
  link: null,
  known: null,
  contacts: undefined,
  stopped: null,
  brought: null,
};

/**
 * What only this tab knows. It is in memory and nowhere else, so it outlives a visit to another page and a session
 * that ended, but not the tab. It belongs to one account: it goes when she signs out herself, when the account is
 * deleted and when someone else signs in. Only a press on "Stop sharing" stays after the first two.
 */
const kept = new WeakMap<QueryClient, Kept>(); // one client for each app
const listeners = new Set<() => void>();

const read = (client: QueryClient) => kept.get(client) ?? NOTHING;

function write(client: QueryClient, next: Kept) {
  kept.set(client, next);
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

/** What is kept for this person. A press on "Stop sharing" outlives `forgetTrip`: it is only the id of a trip. */
const keptOf = (accountId: string, before: Kept): Kept =>
  before.accountId === accountId ? before : { ...NOTHING, accountId, stopped: before.stopped };

/**
 * For the moment when she takes her trip off the screen, presses "Sign out" or confirms that her account is deleted.
 * It does not wait for the reply: when that is lost, the end of the session looks as if it had come by itself, and the
 * next person at this tab would see her trip. If she is still signed in, Check-in loads the trip again.
 */
export function forgetTrip(client: QueryClient) {
  write(client, { ...NOTHING, stopped: read(client).stopped });
  void client.resetQueries({ queryKey: ["trips"] });
}

/** For "Stop sharing" on another page. Call it before the request goes out: it counts like a press in Check-in. */
export function keepStop(client: QueryClient, accountId: string, tripId: string) {
  write(client, { ...keptOf(accountId, read(client)), stopped: { tripId } });
}

/** For another page that has seen that the link is gone. */
export function keepLinkGone(client: QueryClient, accountId: string, trip: Trip | null) {
  const before = read(client);
  if (before.accountId !== accountId) return;
  write(client, { ...before, stopped: null, known: before.known && { trip, at: Date.now() } });
}

onPersonChange((client, accountId) => {
  const { accountId: owner, known } = read(client);
  if (owner === null) return;
  if (owner !== accountId) return write(client, NOTHING);
  // The same person, for example with a new password. The queries have forgotten everything, and the line about a late
  // trip on the other pages reads the trip there.
  if (known?.trip) client.setQueryData(tripKey(owner), known.trip, { updatedAt: known.at });
});

/** Whose trip a guest still sees. */
export function ownerOfKeptTrip(client: QueryClient): string | null {
  const { accountId, known } = read(client);
  return known?.trip ? accountId : null;
}

export const keepWhileSigningIn = (client: QueryClient, brought: Destination) =>
  write(client, { ...read(client), brought });

type Changes = { draft?: Partial<Draft> } & Partial<Pick<Kept, "link" | "known" | "contacts" | "stopped">>;
export type KeptOfHer = ReturnType<typeof useKept>;

/** `brought` is a destination that arrived with this visit to the page. It replaces the one in the form. */
export function useKept(accountId: string, brought: Destination | null) {
  const client = useQueryClient();
  const all = useSyncExternalStore(subscribe, () => read(client));
  const { draft, link, known, contacts, stopped } = all.accountId === accountId ? all : NOTHING;

  const change = useCallback(
    ({ draft, ...changes }: Changes) => {
      const before = read(client);
      // A late answer to the person before must not reach the next one.
      if (before.accountId === accountId) write(client, { ...before, ...changes, draft: { ...before.draft, ...draft } });
    },
    [client, accountId],
  );

  useLayoutEffect(() => {
    const before = read(client);
    const mine = keptOf(accountId, before);
    const destination = brought ?? before.brought;
    const draft = destination ? { ...mine.draft, destination, search: destination.name } : mine.draft;
    write(client, { ...mine, draft, brought: null });
  }, [client, accountId, brought]);

  /** For work that goes on after a wait. Null when this is not the memory of the same person any more. */
  const latest = () => {
    const now = read(client);
    return now.accountId === accountId ? now : null;
  };

  return { draft, link, known, contacts, stopped, change, latest };
}

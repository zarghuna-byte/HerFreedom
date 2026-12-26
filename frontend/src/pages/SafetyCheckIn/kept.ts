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
  /** From SafeRoute, brought by a guest who is signing in. */
  brought: Destination | null;
};

const NOTHING: Kept = {
  accountId: null,
  draft: EMPTY_DRAFT,
  link: null,
  known: null,
  contacts: undefined,
  brought: null,
};

/**
 * What only this tab knows. It is in memory and nowhere else, so it outlives a visit to another page and a session
 * that ended, but not the tab. It belongs to one account: it goes when she signs out herself, when the account is
 * deleted and when someone else signs in.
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

/**
 * For the moment when she takes her trip off the screen, and when she may be signed out without a reply that says so:
 * then it looks as if the session had ended by itself, and the next person at this tab would see her trip. The account
 * stays, because if she is still signed in, Check-in loads the trip again and goes on. The Command Center has a copy of
 * the trip, and her routes.
 */
export function forgetTrip(client: QueryClient) {
  forgetKept(client);
  void client.resetQueries({ queryKey: ["trips"] });
  void client.resetQueries({ queryKey: ["dashboard"] });
}

/**
 * For news about somebody else's session in this browser. What the server has sent for this account stays until this tab
 * finds out that its session has ended, and then nothing is left. The account stays, so that an open form goes on.
 */
export function forgetKept(client: QueryClient) {
  write(client, { ...NOTHING, accountId: read(client).accountId });
}

/** For another page that has asked for the trip. A guest must not read, for example, that a link still works. */
export function keepTrip(client: QueryClient, accountId: string, known: NonNullable<Kept["known"]>) {
  const before = read(client);
  if (before.accountId === accountId && before.known) write(client, { ...before, known });
}

onPersonChange((client, accountId) => {
  const before = read(client);
  const { accountId: owner, known } = before;
  // Check-in can be open already, and then it does not claim the memory again.
  if (owner === null) return write(client, { ...before, accountId });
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

/** What Check-in shows to a guest at the moment. */
const offers = new WeakMap<QueryClient, Destination>();

/** For the page that shows `brought` to a guest. Returns the function for when it does not any more. */
export function offerToKeep(client: QueryClient, brought: Destination) {
  offers.set(client, brought);
  return () => void offers.delete(client);
}

/** For every link to the sign-in page. Only such a press keeps it: a guest who goes away leaves nothing behind. */
export function keepWhileSigningIn(client: QueryClient) {
  const brought = offers.get(client);
  if (brought) write(client, { ...read(client), brought });
}

/** For a guest who comes back from the sign-in page. */
export const keptWhileSigningIn = (client: QueryClient) => read(client).brought;

type Changes = { draft?: Partial<Draft> } & Partial<Pick<Kept, "link" | "known" | "contacts">>;
export type KeptOfHer = ReturnType<typeof useKept>;

/** `brought` is a destination that arrived with this visit to the page. It replaces the one in the form. */
export function useKept(accountId: string, brought: Destination | null) {
  const client = useQueryClient();
  const all = useSyncExternalStore(subscribe, () => read(client));
  const { draft, link, known, contacts } = all.accountId === accountId ? all : NOTHING;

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
    const mine = before.accountId === accountId ? before : { ...NOTHING, accountId };
    const destination = brought ?? before.brought;
    const draft = destination ? { ...mine.draft, destination, search: destination.name } : mine.draft;
    write(client, { ...mine, draft, brought: null });
  }, [client, accountId, brought]);

  /** For work that goes on after a wait. Null when this is not the memory of the same person any more. */
  const latest = () => {
    const now = read(client);
    return now.accountId === accountId ? now : null;
  };

  return { draft, link, known, contacts, change, latest };
}

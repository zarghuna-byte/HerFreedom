import { type QueryClient, useQueryClient } from "@tanstack/react-query";
import { useCallback, useLayoutEffect, useSyncExternalStore } from "react";

import type { Point } from "../../services/area";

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
  /** From SafeRoute, brought by a guest who is signing in. */
  brought: Destination | null;
};

const NOTHING: Kept = { accountId: null, draft: EMPTY_DRAFT, link: null, brought: null };

/**
 * What only this tab knows. It is in memory and nowhere else, so it outlives a visit to another page and a session
 * that ended, but not the tab. It belongs to one account: the next person who opens the page starts with nothing.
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

export const forgetKept = (client: QueryClient) => write(client, NOTHING);

export const keepWhileSigningIn = (client: QueryClient, brought: Destination) =>
  write(client, { ...read(client), brought });

export type ChangeKept = (changes: { draft?: Partial<Draft>; link?: Link | null }) => void;

/** `brought` is a destination that arrived with this visit to the page. It replaces the one in the form. */
export function useKept(accountId: string, brought: Destination | null) {
  const client = useQueryClient();
  const all = useSyncExternalStore(subscribe, () => read(client));
  const { draft, link } = all.accountId === accountId ? all : NOTHING;

  const change: ChangeKept = useCallback(
    ({ draft, ...changes }) => {
      const before = read(client);
      // A late answer to the person before must not reach the next one.
      if (before.accountId === accountId) write(client, { ...before, ...changes, draft: { ...before.draft, ...draft } });
    },
    [client, accountId],
  );

  useLayoutEffect(() => {
    const before = read(client);
    const mine = before.accountId === accountId ? before : NOTHING;
    const destination = brought ?? before.brought;
    const draft = destination ? { ...mine.draft, destination, search: destination.name } : mine.draft;
    write(client, { accountId, draft, link: mine.link, brought: null });
  }, [client, accountId, brought]);

  return { draft, link, change };
}

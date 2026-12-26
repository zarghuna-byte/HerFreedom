import { type QueryClient, useQueryClient } from "@tanstack/react-query";
import { type ComponentType, useSyncExternalStore } from "react";

import { onPersonChange } from "./useMe";

/**
 * What she typed, chose and found on a page shows where she goes, so the next person at this browser must not see it.
 * `person` goes up when it has to go: she signs out or deletes her account, or someone else signs in. It stays the
 * same when her session ends by itself, when she signs in again, and when a guest signs in, who typed it all herself.
 */
type Tab = {
  /** The last account in this tab, also after its session has ended by itself. Null for a guest. */
  owner: string | null;
  person: number;
};

const tabs = new WeakMap<QueryClient, Tab>(); // one client for each app
const listeners = new Set<() => void>();

const read = (client: QueryClient): Tab => tabs.get(client) ?? { owner: null, person: 0 };

function write(client: QueryClient, next: Tab) {
  tabs.set(client, next);
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

onPersonChange((client, accountId) => {
  const { owner, person } = read(client);
  const isTheSame = accountId !== null && (owner === null || owner === accountId);
  write(client, { owner: accountId, person: isTheSame ? person : person + 1 });
});

/** For the press on "Sign out", before the server has answered. She may still be signed in, so the owner stays. */
export function emptyPages(client: QueryClient) {
  const { owner, person } = read(client);
  write(client, { owner, person: person + 1 });
}

/** Another number than before means that nothing from before may stay. */
export function usePersonNumber(): number {
  const client = useQueryClient();
  return useSyncExternalStore(subscribe, () => read(client).person);
}

/** Makes a page, or a part of one, start again empty for the next person. */
export function forOnePerson<Props extends object>(Component: ComponentType<Props>) {
  return function ForOnePerson(props: Props) {
    return <Component key={usePersonNumber()} {...props} />;
  };
}

import { hashKey, type QueryClient, queryOptions, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useLayoutEffect } from "react";
import { useLocation } from "react-router";

import { api, ApiError, onSessionChange, setShownAccount, timeLimit } from "../services/api";
import type { components } from "../services/api-types";

export type Account = components["schemas"]["Account"];

export type Me =
  | { status: "loading"; account: null }
  | { status: "guest"; account: null }
  | { status: "signed-in"; account: Account }
  /** The last check failed, for example with no network. Never show this as "signed out". */
  | { status: "unavailable"; account: null; error: ApiError; retry: () => void };

const ME = ["me"];
const lastAnswer = (client: QueryClient) => client.getQueryData<Account | null>(ME);

/** `null` means guest. */
export const meQuery = queryOptions<Account | null, ApiError>({
  queryKey: ME,
  queryFn: async ({ signal, client }) => {
    const account = await askWhoIsSignedIn(signal);
    const before = lastAnswer(client);
    // The session ended, or someone else signed in in another tab.
    if (before !== undefined && before?.id !== account?.id) forgetLoadedData(client, account);
    if (account && before?.id !== account.id) tellPersonChange(client, account.id); // also the first one in this tab
    return account;
  },
  staleTime: 60_000,
  // Every page asks once (`useAccountChecks`). A dialog that opens does not, because a failed check clears a password.
  refetchOnMount: false,
  // Someone else can have signed in in another tab, and what she types here would go to that account.
  refetchOnWindowFocus: "always",
});

async function askWhoIsSignedIn(signal: AbortSignal): Promise<Account | null> {
  try {
    return await api.get<Account>("/api/auth/me", { signal });
  } catch (error) {
    if (error instanceof ApiError && error.status === 401) return null;
    throw error;
  }
}

/** Who is using the app. */
export function useMe(): Me {
  const { data, error, refetch } = useQuery(meQuery);
  if (error) return { status: "unavailable", account: null, error, retry: () => void refetch() };
  if (data === undefined) return { status: "loading", account: null };
  return data ? { status: "signed-in", account: data } : { status: "guest", account: null };
}

/**
 * The id of the account of the last check that worked, null for a guest and undefined when there was none. For pages
 * with personal data: a check that fails does not mean that she is signed out.
 */
export function useAccountId(): string | null | undefined {
  const { data } = useQuery(meQuery);
  return data === undefined ? undefined : (data?.id ?? null);
}

type PersonChange = (client: QueryClient, accountId: string | null) => void;
const personListeners = new Set<PersonChange>();
export const tellPersonChange: PersonChange = (...change) =>
  personListeners.forEach((listener) => listener(...change));

/**
 * For personal data that a page keeps in memory after a session has ended by itself. It must go when `listener` is
 * called with someone else: this account is signed in, or the user has signed out or deleted the account (null). What a
 * page has in its own state goes with `forOnePerson`.
 */
export function onPersonChange(listener: PersonChange) {
  personListeners.add(listener);
}

/**
 * Call this after signing in, registering, signing out, changing the password and deleting the account.
 * `null` means guest. Nothing that was loaded before stays in memory, except a query with
 * `meta: { public: true }`. Use that only for data that is the same for everyone.
 *
 * The key of a query with personal data must carry the account id: `["trips", account.id]`. Its request must carry the
 * same one, and `api.get` refuses to go without it.
 */
export function changeAccount(client: QueryClient, account: Account | null) {
  switchAccount(client, account);
  tellPersonChange(client, account?.id ?? null);
}

function switchAccount(client: QueryClient, account: Account | null) {
  void client.cancelQueries({ queryKey: ME }); // its answer would be about the person before
  forgetLoadedData(client, account);
  client.setQueryData(ME, account);
}

/**
 * Call this when the server has sent a newer copy of the account. Someone who has signed out in the meantime
 * stays signed out.
 */
export function updateAccount(client: QueryClient, account: Account) {
  if (lastAnswer(client)?.id === account.id) changeAccount(client, account);
}

/**
 * Call this when the account can be another one than this tab knows: the server may have done something although the
 * request failed, for example because the reply was lost, or an answer is for someone else. Without a network nothing
 * changes until she opens another page, which asks again: a failed check would clear a password that she has typed.
 * `showFailure` is for a page without a form that tells her about a failed check. Returns who is signed in, and
 * undefined when the server did not say.
 */
export async function checkAccount(client: QueryClient, { showFailure = false } = {}) {
  const answer = showFailure ? undefined : await askWhoIsSignedIn(timeLimit()).catch(() => undefined);
  // Asks again, because she can have signed out since. The query knows what to do then.
  if (showFailure || answer !== undefined) await client.refetchQueries({ queryKey: ME });
  else await client.invalidateQueries({ queryKey: ME, refetchType: "none" });
  return answer && lastAnswer(client);
}

/**
 * Cancels and removes every query except "who is signed in" and public data. What is on the screen loads again.
 * Also removes finished mutations, because their replies hold names, addresses and phone numbers.
 */
function forgetLoadedData(client: QueryClient, next: Account | null) {
  const cache = client.getQueryCache();
  const queries = cache.findAll({ predicate: (query) => query.queryHash !== hashKey(ME) && !query.meta?.public });
  for (const query of queries) {
    query.reset();
    if (query.getObserversCount() === 0) cache.remove(query);
  }
  const mutations = client.getMutationCache();
  for (const mutation of mutations.getAll()) if (mutation.state.status !== "pending") mutations.remove(mutation);
  // A page that shows personal data asks for it itself, with the id of the next person in the key.
  const before = lastAnswer(client);
  const isOfSomeoneElse = (key: readonly unknown[]) => !!before && before.id !== next?.id && key.includes(before.id);
  void client.refetchQueries({
    type: "active",
    predicate: (query) => queries.includes(query) && !isOfSomeoneElse(query.queryKey),
  });
}

/**
 * Notices when the session has ended or belongs to someone else, and tells the requests whose page this is.
 * `RootLayout` uses this once for the whole app.
 */
export function useAccountChecks() {
  const client = useQueryClient();
  const { key } = useLocation();
  const { data: account = null } = useQuery(meQuery);

  // Together with what is on the screen, and not when the answer comes. So a press is always for the person that she
  // sees, and what the page of the next person loads is for that person.
  useLayoutEffect(() => setShownAccount(account), [account]);

  useEffect(() => {
    void client.refetchQueries({ queryKey: ME, stale: true }, { cancelRefetch: false });
  }, [client, key]);

  useEffect(
    () =>
      onSessionChange((code, sentAt) => {
        if (code === "account_changed") return void checkAccount(client);
        const me = client.getQueryState<Account | null>(ME);
        if (me?.status === "success" && (me.data === null || sentAt < me.dataUpdatedAt)) return; // nothing new
        switchAccount(client, null); // she did not do this herself, so `onPersonChange` does not hear of it
      }),
    [client],
  );
}

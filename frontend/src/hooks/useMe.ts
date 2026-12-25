import { queryOptions, useQuery } from "@tanstack/react-query";

import { api, ApiError } from "../services/api";
import type { components } from "../services/api-types";

export type Account = components["schemas"]["Account"];

export type Me =
  | { status: "loading"; account: null }
  | { status: "guest"; account: null }
  | { status: "signed-in"; account: Account }
  /** We could not ask, for example with no network. Never show this as "signed out". */
  | { status: "unavailable"; account: null; error: ApiError; retry: () => void };

/** `null` means guest. After signing in: `queryClient.setQueryData(meQuery.queryKey, account)`. */
export const meQuery = queryOptions<Account | null, ApiError>({
  queryKey: ["me"],
  queryFn: async ({ signal }) => {
    try {
      return await api.get<Account>("/api/auth/me", { signal });
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) return null;
      throw error;
    }
  },
  staleTime: 60_000,
});

/** Who is using the app. A failed check later on keeps the last answer. */
export function useMe(): Me {
  const { data, error, isFetching, refetch } = useQuery(meQuery);
  if (data) return { status: "signed-in", account: data };
  if (data === null) return { status: "guest", account: null };
  if (error && !isFetching) return { status: "unavailable", account: null, error, retry: () => void refetch() };
  return { status: "loading", account: null };
}

import { useMutation, useQueryClient } from "@tanstack/react-query";

import { api, type ApiError, timeLimit } from "../services/api";
import type { components } from "../services/api-types";
import { type Account, checkAccount, updateAccount } from "./useMe";

/** Changes what the signed-in user has chosen. `useMe` has the present choice as `account.route_history`. */
export function usePreferences() {
  const client = useQueryClient();
  return useMutation<Account, ApiError, components["schemas"]["Preferences"]>({
    mutationFn: (preferences) => api.patch("/api/account/preferences", preferences, { signal: timeLimit() }),
    // Also removes what was loaded, because turning route history off deletes the saved routes.
    onSuccess: (account) => updateAccount(client, account),
    // It may be saved all the same, and then the page has to show it.
    onError: () => void checkAccount(client),
  });
}

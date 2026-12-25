import { type QueryClient, useQuery } from "@tanstack/react-query";

import { api, type ApiError } from "../services/api";
import type { components } from "../services/api-types";

export type Contact = components["schemas"]["ContactOut"];

export const contactsKey = (accountId: string) => ["contacts", accountId];

/** The trusted contacts of the signed-in user, in the order of their names. */
export function useContacts(accountId: string) {
  return useQuery<Contact[], ApiError>({
    queryKey: contactsKey(accountId),
    queryFn: ({ signal }) => api.get("/api/contacts", { signal }),
  });
}

/** Shows a change at once, and then asks the server for its list. */
export function changeContacts(client: QueryClient, accountId: string, change: (contacts: Contact[]) => Contact[]) {
  const queryKey = contactsKey(accountId);
  client.setQueryData<Contact[]>(queryKey, (contacts) => contacts && change(contacts));
  void client.invalidateQueries({ queryKey });
}

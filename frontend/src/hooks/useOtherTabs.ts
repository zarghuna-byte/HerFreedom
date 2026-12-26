import { type QueryClient, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";

import { forgetTrip } from "../pages/SafetyCheckIn/kept";
import { changeAccount, useAccountId } from "./useMe";

/** All that another tab hears. `isSure`: the server has said that she is signed out. */
type SignOut = { accountId: string; isSure: boolean };

const channels = new WeakMap<QueryClient, BroadcastChannel>(); // one client for each app

const forget = (client: QueryClient, { isSure }: SignOut) =>
  isSure ? changeAccount(client, null) : forgetTrip(client);

/**
 * For a sign-out that she asked for, and for the end of her account: what is hers goes from the screen in every tab of
 * this browser. A session that ends by itself is not told to the others, because then her trip has to stay.
 */
export function forgetInEveryTab(client: QueryClient, signOut: SignOut) {
  forget(client, signOut);
  channels.get(client)?.postMessage(signOut);
}

/** Listens to the other tabs. `RootLayout` uses this once for the whole app. */
export function useOtherTabs() {
  const client = useQueryClient();
  const accountId = useAccountId();
  const [whose, setWhose] = useState(accountId); // also after the session has ended, while her trip is still there
  if (accountId && accountId !== whose) setWhose(accountId);

  useEffect(() => {
    let channel: BroadcastChannel;
    try {
      channel = new BroadcastChannel("sheroute.sign-out");
    } catch {
      return; // the browser has none or refuses it: the app goes on as if this were the only tab
    }
    channel.onmessage = ({ data }: MessageEvent<SignOut>) => data.accountId === whose && forget(client, data);
    channels.set(client, channel);
    return () => {
      channels.delete(client);
      channel.close();
    };
  }, [client, whose]);
}

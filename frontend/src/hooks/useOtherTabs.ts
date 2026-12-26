import { type QueryClient, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useLayoutEffect, useState } from "react";

import { forgetKept, forgetTrip } from "../pages/SafetyCheckIn/kept";
import { TIME_LIMIT_MS } from "../services/api";
import { emptyPages } from "./forOnePerson";
import { changeAccount, checkAccount, meQuery, tellPersonChange, useAccountId } from "./useMe";
import { tell } from "./useOutcome";

/**
 * The password for "asked to delete" can be wrong, so nothing goes from the screen yet. "may be signed out": there is
 * no answer to a sign-out. "ask again": it failed.
 */
type News = "asked to sign out" | "asked to delete" | "may be signed out" | "signed out" | "deleted" | "ask again";
/** All that another tab hears. */
type Message = { accountId: string; news: News };

const channels = new WeakMap<QueryClient, BroadcastChannel>(); // one client for each app
/**
 * She has asked to be signed out, here or in another tab, and it can still happen. The tab where she did that can be
 * closed before the answer, so every tab keeps this in mind itself. It ends when the server says that she is still
 * signed in, after the answer or after `until` (the time limit of the request), and with the next change of the account.
 */
const leaving = new WeakMap<QueryClient, { until: number }>();

function hear(client: QueryClient, { accountId, news }: Message) {
  if (news === "deleted") tell({ press: "delete", accountId, pressedAt: Date.now() });
  if (news === "deleted" || news === "signed out") return changeAccount(client, null);
  if (news === "ask again") {
    const asked = leaving.get(client);
    const isLast = () => leaving.get(client) === asked; // she can have pressed again in the meantime
    return void checkAccount(client).then((account) => account && isLast() && leaving.delete(client));
  }
  leaving.set(client, { until: Date.now() + TIME_LIMIT_MS });
  if (news === "asked to delete") return;
  forgetTrip(client);
  // Only at the press. If she is still signed in, what she has typed since then stays.
  if (news === "asked to sign out") emptyPages(client);
}

/**
 * For a sign-out that she asked for, and for the end of her account: what is hers goes from the screen in every tab of
 * this browser. A session that ends by itself is not told to the others, because then her trip has to stay.
 */
export function tellEveryTab(client: QueryClient, message: Message) {
  hear(client, message);
  channels.get(client)?.postMessage(message);
}

/** Listens to the other tabs. `RootLayout` uses this once for the whole app. */
export function useOtherTabs() {
  const client = useQueryClient();
  const accountId = useAccountId();
  const { dataUpdatedAt } = useQuery(meQuery);
  const [whose, setWhose] = useState(accountId); // also after the session has ended, while her trip is still there
  if (accountId && accountId !== whose) setWhose(accountId);

  useLayoutEffect(() => {
    if (leaving.delete(client) && accountId === null) tellPersonChange(client, null); // it did not end by itself
  }, [client, accountId]);

  useLayoutEffect(() => {
    if (accountId && dataUpdatedAt > (leaving.get(client)?.until ?? Infinity)) leaving.delete(client);
  }, [client, accountId, dataUpdatedAt]);

  useEffect(() => {
    let channel: BroadcastChannel;
    try {
      channel = new BroadcastChannel("sheroute.sign-out");
    } catch {
      return; // the browser has none or refuses it: the app goes on as if this were the only tab
    }
    // A tab that knows no account may be hers too: she used it as a guest and then signed in in the other one.
    channel.onmessage = ({ data }: MessageEvent<Message>) => {
      if (!whose || data.accountId === whose) return hear(client, data);
      if (data.news !== "signed out" && data.news !== "deleted") return;
      // Someone else has been signed in here, and this tab has not noticed.
      emptyPages(client);
      if (!accountId) return forgetKept(client);
      // Or that was before her, and the message comes late. Only the server knows whether she is still signed in. Until
      // it says so, her trip stays, because her presses need it.
      leaving.set(client, { until: Date.now() + TIME_LIMIT_MS });
      hear(client, { accountId, news: "ask again" });
    };
    channels.set(client, channel);
    return () => {
      channels.delete(client);
      channel.close();
    };
  }, [client, whose, accountId]);
}

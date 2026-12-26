import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";

import { checkAccount, useAccountId, useMe } from "../../hooks/useMe";
import { api, type ApiError, TIME_LIMIT_MS, timeLimit } from "../../services/api";
import type { components } from "../../services/api-types";
import { tripQuery } from "../SafetyCheckIn/trip";

type Schemas = components["schemas"];
export type Summary = Schemas["DashboardSummary"];
export type HerSummary = Schemas["MyDashboardSummary"];
export type OpenTrip = Pick<Schemas["OpenTrip"], "id" | "destination_name" | "expected_arrival" | "status">;

/** The API looks for hotspots beside its work, and only from this number of public reports on. */
const ENOUGH_FOR_HOTSPOTS = 30;
const ASK_AGAIN_MS = 5_000;
const MOST_TIMES = 6;

/** What Safety Check-in heard so shortly before she opened this page counts as of now. */
const A_MOMENT_MS = 60_000;

type Answer = {
  /** The id of the account that the server answered, and null for a guest. */
  whose: string | null;
  /** What everyone sees. */
  shared: Summary;
  /** What belongs to her. */
  hers?: HerSummary;
};

/** The summary waits for the check of who is signed in. When that gets no answer, the two end after this time. */
const BOTH_MS = 20_000;

/** What the check has left for the summary, at least 5 seconds. A press on "Try again" later gives the usual time. */
function limitAfterCheck(openedAt: number) {
  const left = openedAt + BOTH_MS - Date.now();
  return timeLimit(left > 0 ? Math.min(Math.max(left, 5_000), TIME_LIMIT_MS) : TIME_LIMIT_MS);
}

/** Asks for the person whom this tab knows. Of an answer for someone else, only what everyone sees stays in memory. */
async function askFor(accountId: string | null | undefined, signal: AbortSignal, limit?: AbortSignal): Promise<Answer> {
  const account = accountId ?? null;
  const summary = await api.get<Summary | HerSummary>("/api/dashboard/summary", { signal, limit, account });
  if (!("account_id" in summary)) return { whose: null, shared: summary };
  const { account_id: whose, indicators, recent_reports, trend } = summary;
  if (whose === accountId) return { whose, shared: summary, hers: summary };
  const ofEveryone = indicators.filter(({ key }) => key !== "route_options");
  return { whose, shared: { indicators: ofEveryone, recent_reports, trend } };
}

const isLookingForHotspots = ({ indicators }: Summary) => {
  const find = (key: string) => indicators.find((indicator) => indicator.key === key);
  return !find("hotspots")?.available && (find("reports")?.value ?? 0) >= ENOUGH_FOR_HOTSPOTS;
};

/** Everything on this page that is not the map. Nothing personal comes out of it for a person who is not known. */
export function useSummary() {
  const client = useQueryClient();
  const me = useMe();
  const accountId = useAccountId();
  const [openedAt] = useState(Date.now);
  // Only the first check comes before the summary. "Try again" asks for both at once, and must not ask a third time.
  const [hasChecked, setHasChecked] = useState(false);
  if (!hasChecked && me.status !== "loading") setHasChecked(true);
  const summary = useQuery<Answer, ApiError>({
    // Not marked as public, because the answer depends on who asks. An account id is never one of the two words.
    queryKey: ["dashboard", accountId === undefined ? "not known" : (accountId ?? "guest")],
    queryFn: ({ signal }) => askFor(accountId, signal, accountId === undefined ? limitAfterCheck(openedAt) : undefined),
    enabled: hasChecked,
  });
  const { data, dataUpdatedAt, errorUpdateCount, refetch } = summary;
  const { shared, hers } = data ?? {};

  // She signed in or out somewhere else, or someone else did, and this tab does not know it yet.
  const doesNotFit = data !== undefined && accountId !== undefined && data.whose !== accountId;
  const checkFailed = me.status === "unavailable";
  const hadFailed = useRef(false);
  const runningCheck = useRef<Promise<unknown>>(null);
  useEffect(() => {
    // When "Try again" finds that the account is still hers, the answer for someone else is old too. But that press
    // has just asked who is there, so only the answer has to come again.
    const hasToCheck = !hadFailed.current || checkFailed;
    hadFailed.current = checkFailed;
    if (!doesNotFit) return;
    const check = hasToCheck ? checkAccount(client, { showFailure: true }) : Promise.resolve();
    if (hasToCheck) runningCheck.current = check;
    void check.then(() => {
      if (runningCheck.current === check) runningCheck.current = null;
      // An answer that is still here did not go with a change of account. So she is back already, and it is old.
      return client.refetchQueries({
        queryKey: ["dashboard", accountId ?? "guest"],
        type: "active",
        predicate: ({ state }) => state.data !== undefined,
      });
    });
  }, [client, doesNotFit, accountId, checkFailed]);
  useEffect(
    () => () => {
      if (!runningCheck.current) return;
      // After she has left, a check that fails would clear a password that she types on the next page. So a check that
      // keeps a failure to itself goes on, because the next page must not stay with the wrong account.
      void client.cancelQueries({ queryKey: ["me"] }); // the key of `useMe`
      void checkAccount(client);
    },
    [client], // an effect of its own, or each answer that changes something above would start one more check
  );

  const timesAsked = useRef(0);
  const isLooking = shared !== undefined && isLookingForHotspots(shared);
  useEffect(() => {
    if (!isLooking) timesAsked.current = 0;
    if (!isLooking || timesAsked.current === MOST_TIMES) return;
    const timer = setTimeout(() => {
      timesAsked.current += 1;
      void refetch();
    }, ASK_AGAIN_MS);
    return () => clearTimeout(timer);
  }, [isLooking, dataUpdatedAt, refetch]);

  // What Safety Check-in knows of her trip can be newer, and it is there while the summary loads or when it fails.
  const checkIn = useQuery({ ...tripQuery(accountId ?? ""), enabled: false });
  const isNewer = checkIn.data !== undefined && (!hers || checkIn.dataUpdatedAt > dataUpdatedAt);
  const remembered = isNewer ? undefined : checkIn.data;
  useEffect(() => {
    // Or the other pages would go on with a trip that has ended, or with its old arrival time.
    if (!hers || !remembered) return;
    const { queryKey } = tripQuery(hers.account_id);
    const { current_trip: trip } = hers;
    if (!trip) {
      client.setQueryData(queryKey, null, { updatedAt: dataUpdatedAt });
    } else if (trip.id !== remembered.id) {
      void client.resetQueries({ queryKey }); // another trip, and the summary does not say enough about it
    } else if (trip.expected_arrival !== remembered.expected_arrival || trip.status !== remembered.status) {
      const { expected_arrival, status } = trip;
      client.setQueryData(queryKey, { ...remembered, expected_arrival, status }, { updatedAt: dataUpdatedAt });
    }
  }, [client, hers, remembered, dataUpdatedAt]);

  let trip: OpenTrip | null | undefined = isNewer ? checkIn.data : hers?.current_trip;
  // That there was no trip some time ago is no answer while this page still looks, or when it could not look. But a
  // trip that she has just ended does not come back.
  const isOld = checkIn.dataUpdatedAt < openedAt - A_MOMENT_MS;
  if (trip === null && !hers && (isOld || errorUpdateCount > 0)) trip = undefined;

  return {
    summary,
    me,
    accountId,
    shared,
    /** Only for the account that this tab knows. */
    hers,
    /** Null when she has none, and undefined while nobody can tell. */
    trip: accountId && !doesNotFit ? trip : undefined,
    /** When the server was last asked about this trip. */
    tripUpdatedAt: isNewer ? checkIn.dataUpdatedAt : dataUpdatedAt,
    /** The server says that nobody is signed in. */
    sessionHasEnded: !!accountId && doesNotFit && data.whose === null,
    /** The server has answered someone else. */
    isSomeoneElse: !!accountId && doesNotFit && data.whose !== null,
  };
}

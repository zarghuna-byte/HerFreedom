import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef } from "react";

import { checkAccountAgain, useAccountId, useMe } from "../../hooks/useMe";
import { api, type ApiError } from "../../services/api";
import type { components } from "../../services/api-types";
import { type Trip, tripKey } from "../SafetyCheckIn/trip";

type Schemas = components["schemas"];
export type Summary = Schemas["DashboardSummary"];
export type HerSummary = Schemas["MyDashboardSummary"];
export type OpenTrip = Pick<Schemas["OpenTrip"], "destination_name" | "expected_arrival" | "status">;

/** The API looks for hotspots beside its work, and only from this number of public reports on. */
const ENOUGH_FOR_HOTSPOTS = 30;
const ASK_AGAIN_MS = 5_000;
const MOST_TIMES = 6;

const isHers = (summary: Summary | HerSummary): summary is HerSummary => "current_trip" in summary;

const isLookingForHotspots = ({ indicators }: Summary) => {
  const find = (key: string) => indicators.find((indicator) => indicator.key === key);
  return !find("hotspots")?.available && (find("reports")?.value ?? 0) >= ENOUGH_FOR_HOTSPOTS;
};

/** Everything on this page that is not the map. Nothing personal comes out of it for a person who is not known. */
export function useSummary() {
  const client = useQueryClient();
  const me = useMe();
  const accountId = useAccountId();
  const summary = useQuery<Summary | HerSummary, ApiError>({
    // Not marked as public, because the answer depends on who asks. An account id is never one of the two words.
    queryKey: ["dashboard", accountId === undefined ? "not known" : (accountId ?? "guest")],
    queryFn: ({ signal }) => api.get("/api/dashboard/summary", { signal }),
    enabled: me.status !== "loading",
  });
  const { data, dataUpdatedAt, refetch } = summary;
  const hers = accountId && data && isHers(data) ? data : undefined;

  // She signed in or out somewhere else, and this tab does not know it yet.
  const doesNotFit = data !== undefined && accountId !== undefined && isHers(data) !== (accountId !== null);
  useEffect(() => {
    if (doesNotFit) void checkAccountAgain(client);
  }, [client, doesNotFit, dataUpdatedAt]);

  const timesAsked = useRef(0);
  const isLooking = data !== undefined && isLookingForHotspots(data);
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
  const checkIn = useQuery<Trip | null>({ queryKey: tripKey(accountId ?? ""), enabled: false });
  const isNewer = checkIn.data !== undefined && (!hers || checkIn.dataUpdatedAt > dataUpdatedAt);
  const hasEnded = !!checkIn.data && !isNewer && hers?.current_trip === null;
  useEffect(() => {
    // Or the other pages would go on to say that the arrival time of this trip has passed.
    if (hasEnded) client.setQueryData(tripKey(accountId!), null, { updatedAt: dataUpdatedAt });
  }, [client, hasEnded, accountId, dataUpdatedAt]);
  const trip: OpenTrip | null | undefined = isNewer ? checkIn.data : hers?.current_trip;

  return {
    summary,
    me,
    accountId,
    /** What everyone sees. */
    shared: data && !hers && isHers(data) ? withoutHerRoutes(data) : data,
    /** What belongs to her. Only for the account that this tab knows. */
    hers,
    /** Null when she has none, and undefined while nobody can tell. */
    trip: accountId ? trip : undefined,
    /** The server says that nobody is signed in. */
    sessionHasEnded: !!accountId && doesNotFit,
  };
}

const withoutHerRoutes = ({ indicators, ...rest }: Summary): Summary => ({
  ...rest,
  indicators: indicators.filter(({ key }) => key !== "route_options"),
});

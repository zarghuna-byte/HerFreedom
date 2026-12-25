import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { Link, useMatch } from "react-router";

import { useMe } from "../../hooks/useMe";
import { useNow } from "../../hooks/useNow";
import { type Trip, tripKey } from "../../pages/SafetyCheckIn/trip";

/**
 * Says on the other pages that the arrival time of her trip has passed. It asks the server for nothing: it knows the
 * trip only after she has opened Safety Check-in in this tab.
 */
export function LateTrip() {
  const me = useMe();
  const now = useNow();
  const hasItsOwnText = useMatch("/app/check-in") !== null;

  // A failed check of the account does not mean that she is signed out.
  const [accountId, setAccountId] = useState<string | null>(null);
  const signedIn = me.account?.id ?? null;
  if (me.status !== "unavailable" && signedIn !== accountId) setAccountId(signedIn);

  const { data: trip } = useQuery<Trip | null>({ queryKey: tripKey(accountId ?? ""), enabled: false });
  if (!accountId || hasItsOwnText) return null;

  const isLate = !!trip && (trip.status === "overdue" || Date.parse(trip.expected_arrival) <= now);
  return (
    // There before its text, and the same element on every page, so that a screen reader says it once.
    <div role="status" className="bg-amber-soft px-4 text-amber sm:px-6 lg:px-10">
      {isLate && (
        <p className="py-1">
          The arrival time of your trip has passed.{" "}
          <Link
            to="/app/check-in"
            className="inline-flex min-h-11 items-center font-semibold underline decoration-2 underline-offset-4"
          >
            Open Safety Check-in
          </Link>
        </p>
      )}
    </div>
  );
}

import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { useParams } from "react-router";

import { Badge } from "../../components/common/Badge";
import { buttonClass } from "../../components/common/Button";
import { Card } from "../../components/common/Card";
import { ErrorState } from "../../components/common/ErrorState";
import { Skeleton } from "../../components/common/Skeleton";
import { lazyMap, MapSlot } from "../../components/maps/MapSlot";
import { useNow } from "../../hooks/useNow";
import { api, type ApiError } from "../../services/api";
import type { components } from "../../services/api-types";
import { toServerTime } from "../../services/clock";
import { dayOf, duration, timeOf, whenOf } from "../../services/karachi-time";

const SharedTripMap = lazyMap(() => import("./SharedTripMap"));

type SharedTripOut = components["schemas"]["SharedTripOut"];

const REFRESH_MS = 30_000;
/** She can stop sharing at any time. So a place that was not confirmed for this long is not shown any more. */
const FRESH_MS = 90_000;

/** For whoever has the link. It never says whose trip this is, because the server does not say it either. */
export default function SharedTrip() {
  const { token } = useParams();
  const now = useNow();
  const [ended, setEnded] = useState<string | null>(null);
  const hasEnded = ended === token;

  const shared = useQuery<SharedTripOut, ApiError>({
    queryKey: ["shared-trip", token],
    queryFn: ({ signal }) => api.get(`/api/shared-trips/${encodeURIComponent(token!)}`, { signal }),
    enabled: !hasEnded, // a link that has ended never works again
    staleTime: REFRESH_MS, // also when the visitor comes back to this tab often
    refetchInterval: REFRESH_MS,
    gcTime: 0,
  });
  // Not the status: a server on the way can answer 404 as well.
  if (shared.error?.code === "not_found" && !hasEnded) setEnded(token!);

  const { data: trip, error } = shared;
  // A reply gives the time of the server only in whole seconds, so a check-in of this moment can be ahead of our clock.
  const recordedAt = trip?.last_location ? Date.parse(trip.last_location.at) : 0;
  return (
    <div className="mx-auto max-w-2xl space-y-6">
      <h1 className="text-3xl sm:text-4xl">Shared trip</h1>
      {hasEnded ? (
        <Ended />
      ) : trip ? (
        <Trip
          trip={trip}
          now={Math.max(now, recordedAt)}
          checkedAt={Math.max(toServerTime(shared.dataUpdatedAt), recordedAt)}
          error={error}
          isFresh={!error && Date.now() - shared.dataUpdatedAt < FRESH_MS}
        />
      ) : error ? (
        <ErrorState title="This trip did not load" message={error.message} onRetry={() => void shared.refetch()} />
      ) : (
        <Skeleton label="Loading the trip" lines={6} />
      )}
    </div>
  );
}

function Ended() {
  return (
    <Card>
      <h2 className="text-2xl">This link has ended</h2>
      <div className="mt-2 space-y-2">
        <p>
          It shows no trip any more. A link ends when the trip ends or when sharing is stopped. That does not say how the
          trip went, so ask the person who sent it to you.
        </p>
        <p>If the link never worked, check that you have the whole address.</p>
      </div>
    </Card>
  );
}

type TripProps = {
  trip: SharedTripOut;
  now: number;
  /** When the server last confirmed what is shown here. */
  checkedAt: number;
  error: ApiError | null;
  isFresh: boolean;
};

function Trip({ trip, now, checkedAt, error, isFresh }: TripProps) {
  const arrival = Date.parse(trip.expected_arrival);
  const isLate = trip.status === "overdue" || arrival <= now;
  // The sharing may have stopped since the last answer.
  const place = isFresh ? trip.last_location : null;

  return (
    <>
      <p>
        Someone shared this trip with you. This page does not say who, so think of who sent you the link. SheRoute tells
        nobody about a trip, and nobody at SheRoute watches it.
      </p>

      {!isFresh && (
        <div role="status" className="rounded-card bg-amber-soft p-4 text-amber">
          <p className="font-semibold">
            {error ? "This page could not be refreshed" : "Checking for the newest information"}
          </p>
          <p>
            The trip is shown as it was at {whenOf(checkedAt, now)}. It may have changed or ended since then, so no
            position is shown. {error?.message}
          </p>
        </div>
      )}

      <Card as="section" aria-labelledby="destination-heading">
        <p id="destination-label">Destination</p>
        <h2 id="destination-heading" aria-describedby="destination-label" dir="auto" className="text-2xl wrap-anywhere">
          {trip.destination_name}
        </h2>
        <p className="mt-4">Expected arrival</p>
        <p className="text-lg font-semibold">
          {timeOf(arrival)} {dayOf(arrival, now)}
        </p>
        {isFresh && (
          <div role="status" className="mt-2">
            {isLate ? (
              <>
                <Badge tone="amber">The arrival time has passed</Badge>
                <p className="mt-2">
                  The trip is still open. This does not say why: a phone can be switched off or without internet, or
                  someone forgets to end the trip. Call or write to the person who sent you the link. If you think that
                  someone needs help now, press the red Emergency button at the bottom left. It shows numbers to call.
                </p>
              </>
            ) : (
              <Badge tone="neutral">The arrival time is still to come</Badge>
            )}
          </div>
        )}
      </Card>

      {/* The long words here, such as an address, are wider than a small phone with large text. */}
      <Card as="section" aria-labelledby="place-heading" className="wrap-anywhere">
        <h2 id="place-heading" className="text-xl">
          Last check-in with a position
        </h2>
        {place ? (
          <div className="mt-2 space-y-3">
            <p>
              Recorded at {whenOf(place.at, now)}, {ago(now - Date.parse(place.at))}. This is where the phone was then. It
              is not a live position.
            </p>
            <a
              href={`https://www.openstreetmap.org/?mlat=${place.lat}&mlon=${place.lon}#map=17/${place.lat}/${place.lon}`}
              target="_blank"
              rel="noreferrer"
              className={buttonClass("secondary")}
            >
              <span>
                Open the place of the last check-in on OpenStreetMap <span className="sr-only">(opens in a new tab)</span>
              </span>
            </a>
          </div>
        ) : (
          <p className="mt-2">
            {isFresh
              ? "This link shows no position. Either the position is not shared, or there was no check-in with a position yet."
              : "No position is shown until this page can be refreshed."}
          </p>
        )}
        <div className="mt-4">
          <MapSlot>
            <SharedTripMap
              destination={trip.destination}
              destinationName={trip.destination_name}
              place={place}
              placeLabel={place ? `Place of the last check-in, recorded at ${whenOf(place.at, now)}` : ""}
            />
          </MapSlot>
        </div>
      </Card>

      <p className="text-sm">
        All times are in Peshawar, Pakistan. This page looks for changes every 30 seconds while it is open. Last checked at{" "}
        {whenOf(checkedAt, now)}.
      </p>
    </>
  );
}

const ago = (ms: number) => (ms < 60_000 ? "less than a minute ago" : `${duration(ms)} ago`);

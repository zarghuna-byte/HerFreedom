import { useQuery, useQueryClient } from "@tanstack/react-query";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { Link } from "react-router";

import { Button, buttonClass } from "../../components/common/Button";
import { Card } from "../../components/common/Card";
import { ErrorState, TryAgain } from "../../components/common/ErrorState";
import { Skeleton } from "../../components/common/Skeleton";
import { contactsQuery } from "../../hooks/useContacts";
import type { Me } from "../../hooks/useMe";
import { useNow } from "../../hooks/useNow";
import { type Outcome, useTellOutcome } from "../../hooks/useOutcome";
import { toServerTime } from "../../services/clock";
import { whenOf } from "../../services/karachi-time";
import { ActiveTrip } from "./ActiveTrip";
import { type Destination, EMPTY_DRAFT, type Link as TripLink, useKept } from "./kept";
import { Intro, StartForm } from "./StartForm";
import { FROM_HERE, type Trip, tripKey, tripQuery, type TripWithLink } from "./trip";
import { useFocusAfter } from "./useFocusAfter";

const REFRESH_MS = 30_000;

type CheckInProps = {
  accountId: string;
  me: Me;
  brought: Destination | null;
  /** Takes everything about this person off the screen. */
  onForget: () => void;
};

/** The trip of one person, or the form for a new one. */
export function CheckIn({ accountId, me, brought, onForget }: CheckInProps) {
  const client = useQueryClient();
  const now = useNow();
  const kept = useKept(accountId, brought);
  const { draft, link, change } = kept;
  const signedOut = me.status === "guest";

  const current = useQuery({
    ...tripQuery(accountId),
    enabled: me.status === "signed-in",
    refetchInterval: REFRESH_MS,
    gcTime: Infinity, // still there when she comes back to this page without a network
  });
  const contactList = useQuery({ ...contactsQuery(accountId), enabled: me.status === "signed-in" });

  // The queries forget their answers when the session ends. This page does not.
  const { data, dataUpdatedAt } = current;
  const known = data === undefined ? kept.known : { trip: data, at: dataUpdatedAt };
  const contacts = contactList.data ?? kept.contacts;
  useEffect(() => {
    if (data !== undefined) change({ known: { trip: data, at: dataUpdatedAt } });
  }, [data, dataUpdatedAt, change]);
  useEffect(() => {
    if (contactList.data) change({ contacts: contactList.data });
  }, [contactList.data, change]);

  const [endedHere, setEndedHere] = useState<string | null>(null);
  const [wasOpenAlready, setWasOpenAlready] = useState(false);

  const trip = known?.trip;
  const [before, setBefore] = useState<Trip | null>(null);
  if (trip && trip !== before) setBefore(trip);
  const heading = useRef<HTMLHeadingElement>(null);
  const notice = useRef<HTMLParagraphElement>(null);
  useFocusAfter(known ? (trip?.id ?? "form") : undefined, trip ? heading : notice);

  // Also when the reply to "Start trip" got lost: what she filled in has become this trip. The next one starts with
  // every switch off.
  const isFromDraft =
    !!trip &&
    trip.destination_name === draft.destination?.name &&
    Date.parse(trip.expected_arrival) === draft.arrival;
  useEffect(() => {
    if (isFromDraft) change({ draft: EMPTY_DRAFT });
  }, [isFromDraft, change]);

  /** Shows the trip that came with a reply, also when she has left the page in the meantime. */
  async function show(next: Trip | null, changes: { link?: TripLink | null } = {}) {
    if (!kept.latest()?.known) return; // she may have signed out in the meantime, so nothing of hers comes back
    change({ ...changes, known: { trip: next, at: Date.now() } });
    const queryKey = tripKey(accountId);
    await client.cancelQueries({ queryKey }); // an answer from before must not replace it
    // Without earlier data the session has ended by itself.
    client.setQueryData<Trip | null>(queryKey, (before) => (before === undefined ? undefined : next));
  }

  /** A trip that has a new link comes with the address of it. */
  const showWithLink = ({ share_url, ...next }: TripWithLink) =>
    show(next, { link: share_url === null ? null : { tripId: next.id, since: next.shared_since, url: share_url } });

  function refresh() {
    void current.refetch();
    void contactList.refetch();
  }
  const tellOutcome = useTellOutcome(!!known);
  function onOutcome(outcome: Outcome) {
    tellOutcome(outcome);
    if (outcome.error) refresh();
  }
  const problem = me.status === "unavailable" ? me.error : current.error;
  const tryAgain = () => (me.status === "unavailable" ? me.retry() : refresh());

  if (!known) {
    if (signedOut) return <SignedOut />; // nothing of hers is on the screen
    if (!problem) return <Skeleton label="Loading your trip" lines={6} />;
    return (
      <ErrorState
        title="We could not look for an open trip"
        message={`A trip that you started goes on. ${problem.message}`}
        onRetry={tryAgain}
      />
    );
  }

  // A reply has its own time only in whole seconds, so it can seem to be from before a check-in of this moment.
  const lastCheckIn = trip?.last_checkin_at ? Date.parse(trip.last_checkin_at) : 0;
  const asOf = whenOf(Math.max(toServerTime(known.at), lastCheckIn), now);
  return (
    <>
      {signedOut ? (
        <SignedOut onForget={onForget}>
          {trip ? (
            <p>
              Your trip is still running{trip.share_enabled && ", and its link still works"}. Below is what we knew at{" "}
              {asOf}. Sign in to check in, to change the arrival time or to end the trip.
            </p>
          ) : (
            <p>
              What you filled in below stays in this tab until you close it or load the page again. It comes back only
              for you, when you sign in here.
            </p>
          )}
        </SignedOut>
      ) : (
        problem && (
          <OutOfDate
            title={me.status === "unavailable" ? "We could not check your account" : "This page could not be refreshed"}
            message={problem.message}
            onRetry={tryAgain}
          >
            {trip && `Your trip is shown as it was at ${asOf}, so it may be out of date.`}
          </OutOfDate>
        )
      )}

      {trip ? (
        <>
          {wasOpenAlready && (
            <p className="rounded-control bg-amber-soft px-4 py-3 text-amber">
              You already had an open trip, so no new one was started. This is the open one.
            </p>
          )}
          <ActiveTrip
            key={trip.id}
            accountId={accountId}
            trip={trip}
            contact={contacts?.find(({ id }) => id === trip.contact_id)}
            kept={kept}
            link={link?.tripId === trip.id && link.since === trip.shared_since ? link.url : null}
            now={now}
            signedOut={signedOut}
            headingRef={heading}
            show={show}
            showWithLink={showWithLink}
            onOutcome={(outcome) => onOutcome({ ...outcome, tripId: trip.id })}
            onEnd={() => setEndedHere(trip.id)}
          />
          {draft.destination && (
            <p>
              You can start a trip to <strong dir="auto">{draft.destination.name}</strong> after you end this one.
            </p>
          )}
        </>
      ) : (
        <>
          {before && (
            <p ref={notice} tabIndex={-1} className="rounded-control bg-mint-soft px-4 py-3 text-mint outline-none">
              Your trip to <span dir="auto">{before.destination_name}</span>{" "}
              {endedHere === before.id
                ? "has ended."
                : "is not open any more. You ended it on another device, or it closed by itself 12 hours after the arrival time."}
              {before.share_enabled && " Its link no longer works."}
            </p>
          )}
          <Intro />
          <StartForm
            draft={draft}
            contacts={contacts}
            contactsFailed={!!contactList.error}
            now={now}
            signedOut={signedOut}
            onChange={(changes) => change({ draft: changes })}
            onReloadContacts={() => void contactList.refetch()}
            onStarted={async (started) => {
              change({ draft: EMPTY_DRAFT });
              setWasOpenAlready(false);
              await showWithLink(started);
            }}
            onOutcome={(outcome) => {
              setWasOpenAlready(outcome.error?.code === "trip_active");
              onOutcome(outcome);
            }}
          />
        </>
      )}
    </>
  );
}

/** Her session ended while the page was open. `onForget` is for a page that still shows something of hers. */
function SignedOut({ onForget, children }: { onForget?: () => void; children?: ReactNode }) {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    // The button that she pressed is gone, and the focus with it.
    if (document.activeElement === document.body) heading.current!.focus();
  }, []);
  return (
    <Card>
      <h2 ref={heading} tabIndex={-1} className="text-2xl outline-none">
        You are signed out on this device
      </h2>
      <div className="mt-2 space-y-2">{children}</div>
      <div className="mt-5 flex flex-wrap gap-3">
        <Link to="/sign-in" state={FROM_HERE} className={buttonClass("primary")}>
          Sign in
        </Link>
        {onForget && (
          <Button variant="secondary" onClick={onForget}>
            Remove this from the screen
          </Button>
        )}
      </div>
    </Card>
  );
}

type OutOfDateProps = { title: string; message: string; onRetry: () => void; children?: ReactNode };

/** What is on the screen still counts, so this is a note above it and not an `ErrorState` in its place. */
function OutOfDate({ title, message, onRetry, children }: OutOfDateProps) {
  return (
    <div className="rounded-card bg-amber-soft p-4 text-amber">
      <div role="status">
        <p className="font-semibold">{title}</p>
        <p>
          {children} {message}
        </p>
      </div>
      <TryAgain className="mt-3" onClick={onRetry} />
    </div>
  );
}

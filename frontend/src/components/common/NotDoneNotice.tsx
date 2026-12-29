import { useQuery } from "@tanstack/react-query";
import { type ReactNode, useEffect, useEffectEvent, useState } from "react";
import { Link, useLocation } from "react-router";

import { useAccountId } from "../../hooks/useMe";
import { MAY_BE_DELETED, onOutcome, type Outcome, type Press } from "../../hooks/useOutcome";
import { type Trip, tripQuery } from "../../pages/SafetyCheckIn/trip";
import { isUnclear, onSessionChange } from "../../services/api";
import { toServerTime } from "../../services/clock";
import { Button, buttonClass } from "./Button";
import { Icon } from "./Icon";
import "./NotDoneNotice.css";

type AboutPress = {
  refused: string;
  /** Nobody knows whether it was done. */
  unclear: string;
  /** What follows when the trip can have a link. */
  link?: string;
  /** It would also have ended the link of an open trip. */
  endsLink?: true;
  /** Whether this trip, which is newer than the press, leaves nothing to say. Another trip always does. */
  isOver?: (trip: Trip | null, failure: Failure) => boolean;
  page?: "Settings";
};

/** When several presses have failed, the notice is about the first one of these. */
const PRESSES: Record<Press, AboutPress> = {
  stop: {
    refused: "Sharing was not stopped",
    unclear: "We do not know whether sharing has stopped",
    link: ", so the link may still work",
    endsLink: true,
    isOver: (trip) => !trip?.share_enabled,
  },
  arrived: {
    refused: "Your trip did not end",
    unclear: "We do not know whether your trip has ended",
    link: ", so a link to it may still work",
    endsLink: true,
    isOver: (trip) => !trip,
  },
  cancel: {
    refused: "Your trip did not end",
    unclear: "We do not know whether your trip has ended",
    link: ", so a link to it may still work",
    endsLink: true,
    isOver: (trip) => !trip,
  },
  link: {
    refused: "There is no new link",
    unclear: "We do not know whether there is a new link",
    link: ", and an old one may still work",
    endsLink: true,
    isOver: (trip) => !trip?.share_enabled,
  },
  delete: {
    refused: "Your account was not deleted",
    unclear: "We do not know whether your account was deleted",
    endsLink: true,
    page: "Settings",
  },
  "sign out": {
    refused: "You are still signed in here",
    unclear: "You may still be signed in here",
    page: "Settings",
  },
  start: {
    refused: "Your trip did not start",
    unclear: "We do not know whether your trip started",
    isOver: (trip, { unclear }) => !!trip && unclear, // when it was refused, this is another trip
  },
  ok: {
    refused: "Your check-in was not saved",
    unclear: "We do not know whether your check-in was saved",
    isOver: (trip, { unclear, pressedAt }) =>
      unclear && !!trip?.last_checkin_at && Date.parse(trip.last_checkin_at) >= toServerTime(pressedAt),
  },
  later: {
    refused: "Your arrival time was not changed",
    unclear: "We do not know whether your arrival time was changed",
  },
  position: {
    refused: "Your position was not added to the link",
    unclear: "We do not know whether your position is on the link",
    isOver: (trip) => !trip?.share_enabled,
  },
};

const ENDS_LINK: Record<string, Press> = {
  "POST /api/trips/stop-sharing": "stop",
  "POST /api/trips/complete": "arrived",
  "POST /api/trips/cancel": "cancel",
  "DELETE /api/account": "delete",
};

/** The last trip that this tab knew of. It outlives the session, because the trip itself goes from the memory then. */
type Known = { accountId: string; tripId: string | undefined; hasLink: boolean };

type Failure = Omit<Outcome, "error"> & { unclear: boolean };

const mayBeDeleted = ({ press, unclear }: Failure) => press === "delete" && unclear;

/**
 * She pressed something and it was not done, or nobody knows, and there is no page any more that says so. So this says
 * it, on every page, until she closes it or the same thing has worked. There are two reasons:
 * - She has left the page of the press (`useTellOutcome`). Also for the end of a link when nobody is signed in any more:
 *   after a sign-out her trip is gone from the page.
 * - Another account is signed in now. The page changes to that account, and with it goes every word about the press.
 *
 * Once she has deleted the account, there is no trip and no link of it, so nothing about it is left to say.
 *
 * Somebody else may read it. When she is not signed in, it says nothing about the account or the trip, except when the
 * reply to a deletion got lost: then nothing else can tell her why she is signed out.
 */
export function NotDoneNotice() {
  const accountId = useAccountId();
  const { data: trip, dataUpdatedAt } = useQuery({ ...tripQuery(accountId ?? ""), enabled: false });
  const [refused, setRefused] = useState<{ accountId: string | undefined; endsLink: boolean } | null>(null);
  const [failures, setFailures] = useState<Failure[]>([]);
  const [accountBefore, setAccountBefore] = useState(accountId);
  if (accountId !== accountBefore) setAccountBefore(accountId);
  const [known, setKnown] = useState<Known>();
  if (accountId && trip !== undefined) {
    const now: Known = { accountId, tripId: trip?.id, hasLink: !!trip?.share_enabled };
    if (known?.accountId !== accountId || known.tripId !== now.tripId || known.hasLink !== now.hasLink) setKnown(now);
  }
  const tripOf = useEffectEvent((account: string | undefined) =>
    known?.accountId === account ? known?.tripId : undefined,
  );

  useEffect(() => {
    const deleted = new Set<string | undefined>();
    const withoutPress = (press: Press) => (all: Failure[]) => all.filter((one) => one.press !== press);
    const add = (failure: Failure) => setFailures((all) => [...withoutPress(failure.press)(all), failure]);
    const stopOutcomes = onOutcome(({ error, ...outcome }) => {
      if (deleted.has(outcome.accountId)) return; // its request was still on its way
      if (!error && outcome.press === "delete") {
        deleted.add(outcome.accountId);
        setFailures([]);
        setRefused((before) => (before?.accountId === outcome.accountId ? null : before));
      } else if (!error) setFailures(withoutPress(outcome.press));
      else if (error.code !== "account_changed") add({ ...outcome, unclear: isUnclear(error) }); // that is below
    });
    const stopSessionChanges = onSessionChange((code, sentAt, request, accountId) => {
      if (deleted.has(accountId)) return;
      const press = ENDS_LINK[request];
      if (code === "sign_in_required") {
        const tripId = press === "delete" ? undefined : tripOf(accountId); // the account is more than one trip
        if (press) add({ press, accountId, tripId, pressedAt: sentAt, unclear: false });
      } else if (!request.startsWith("GET ")) {
        // What comes after it does not take away the words about the link.
        setRefused((before) => (press ? { accountId, endsLink: true } : (before ?? { accountId, endsLink: false })));
      }
    });
    return () => {
      stopOutcomes();
      stopSessionChanges();
    };
  }, []);

  const isOver = (failure: Failure) => {
    if (accountId === null) return failure.press === "sign out";
    if (failure.accountId !== accountId) return true; // the next person must not read about it
    if (accountBefore === null && mayBeDeleted(failure)) return true; // she could sign in, so it is not deleted
    if (trip === undefined || dataUpdatedAt < failure.pressedAt) return false;
    if (failure.tripId && failure.tripId !== trip?.id) return true; // she could stop the wrong link
    return !!PRESSES[failure.press].isOver?.(trip, failure);
  };
  if (failures.some(isOver)) setFailures(failures.filter((failure) => !isOver(failure)));

  /** After "Stop sharing" always, because she can have pressed it for a link that this tab does not know. */
  const canHaveLink = ({ press, accountId }: Failure) =>
    press === "stop" || !known || known.accountId !== accountId || known.hasLink;

  const inOrder = (Object.keys(PRESSES) as Press[]).map((name) => failures.find(({ press }) => press === name));
  const first = inOrder.find((failure) => failure !== undefined);
  if (first && accountId) {
    const { page = "Check-in", refused, unclear, link } = PRESSES[first.press];
    return (
      <Notice
        page={page}
        todo={first.unclear ? "to look" : "to try again"}
        onClose={() => setFailures(failures.filter((one) => one !== first))}
      >
        {first.unclear ? unclear : refused}
        {canHaveLink(first) && link}.
      </Notice>
    );
  }
  if (first) {
    return (
      <Notice onClose={() => setFailures([])}>
        {failures.some(mayBeDeleted)
          ? MAY_BE_DELETED
          : "The account was signed out here, and a button press may not have counted."}
        {failures.some((one) => PRESSES[one.press].endsLink && canHaveLink(one) && !mayBeDeleted(one)) &&
          " A trip link may still work. To end it, sign in to that account and press “Stop sharing”."}
      </Notice>
    );
  }
  if (!refused) return null;
  return (
    <Notice onClose={() => setRefused(null)}>
      Another account has signed in here. Something that was pressed for the account before was not done.{" "}
      {refused.endsLink && "A trip link of that account may still work. "}
      Sign in to that account to do it again.
    </Notice>
  );
}

const PATHS = { "Check-in": "/app/check-in", Settings: "/app/settings" };

type NoticeProps = {
  /** Where she can see how it is, or try again. */
  page?: keyof typeof PATHS;
  todo?: string;
  onClose: () => void;
  children: ReactNode;
};

function Notice({ page, todo, onClose, children }: NoticeProps) {
  const { pathname } = useLocation();
  const goesTo = page && pathname !== PATHS[page] && page; // she can be there already
  return (
    // Above the chat, which covers the page on a phone. While a dialog is open, the page is `inert`: this waits then, and
    // a screen reader hears it when the dialog closes. With large text it scrolls, so the Emergency button stays free.
    <div className="not-done sticky top-0 z-[1200] flex flex-wrap items-start justify-between gap-x-4 gap-y-2 overflow-y-auto bg-amber-soft px-4 py-3 text-amber shadow-card in-[[inert]]:invisible sm:px-6 lg:px-10">
      <div role="alert" className="flex min-w-0 flex-1 basis-60 gap-3">
        <Icon name="alert" className="mt-0.5" />
        <p>
          {children}
          {goesTo && ` Open ${goesTo} ${todo}.`}
        </p>
      </div>
      {goesTo && (
        <Link to={PATHS[goesTo]} className={buttonClass("secondary")}>
          Open {goesTo}
        </Link>
      )}
      <Button
        variant="secondary"
        aria-label="Close this message"
        onClick={() => {
          onClose();
          document.getElementById("main")?.focus({ preventScroll: true }); // the button is gone
        }}
      >
        Close
      </Button>
    </div>
  );
}

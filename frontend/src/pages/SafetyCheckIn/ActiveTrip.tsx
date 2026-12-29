import { type RefObject, useEffect, useEffectEvent, useId, useRef, useState } from "react";

import { Badge } from "../../components/common/Badge";
import { Button } from "../../components/common/Button";
import { Card } from "../../components/common/Card";
import { useOpenEmergencyPanel } from "../../components/common/EmergencyPanel";
import { Icon } from "../../components/common/Icon";
import { LocationMessage } from "../../components/maps/LocationMessage";
import { useLocation } from "../../hooks/useLocation";
import { useAlertService } from "../../hooks/useAlertService";
import { type Outcome, READ_MS } from "../../hooks/useOutcome";
import { api, ApiError, isUnclear, timeLimit } from "../../services/api";
import type { Point } from "../../services/area";
import { serverNow } from "../../services/clock";
import { dayOf, duration, timeOf, whenOf } from "../../services/uk-time";
import type { KeptOfHer } from "./kept";
import { forgetPress, keepPress, readPress, usePress } from "./press";
import { ShareTrip } from "./ShareTrip";
import { Reminders } from "./StartForm";
import type { Contact, Trip, TripWithLink } from "./trip";
import { notDone, type Result, useActions } from "./useActions";

const MINUTE = 60_000;
const ALERT_AFTER = 15 * MINUTE; // as in backend/services/trip_service.py

/**
 * The link shows a place without saying how exact it is, so a rougher position would mislead. In metres, the same as
 * in `LocationMessage`, which tells her that the position is rough.
 */
const EXACT_ENOUGH = 500;

const NOBODY_SEES = "Nobody else sees this check-in.";
const ADDED = "Your check-in is saved, and your position is on the link.";
const NOT_ADDED = `Your check-in is saved. Your position was not added to the link. ${NOBODY_SEES}`;
const KEPT_BACK = "Your check-in is saved without your position, because the old link may still work.";

const NOT_SAVED = notDone(
  "Your check-in was not saved.",
  "We do not know whether your check-in was saved. Look at the last check-in above before you press again.",
);
const NOT_CHANGED = notDone(
  "Your arrival time was not changed.",
  "We do not know whether your arrival time was changed. Look at the arrival above before you press again.",
);
const NOT_STOPPED = notDone(
  "We could not stop sharing, so the link may still work.",
  "We do not know whether sharing has stopped, so the link may still work.",
);
const NOT_ENDED = notDone(
  "Your trip did not end.",
  "We do not know whether your trip ended. If it is still here in a moment, press “I've arrived” again.",
);

/** Null when there is no open trip any more. It has ended then, and its link with it. See `forgetPress`. */
const unlessEnded = <T,>(request: Promise<T>) =>
  request.catch((error: ApiError) => {
    if (error.code !== "not_found") throw error;
    return null;
  });

type Action = "ok" | "position" | "later" | "arrived" | "cancel" | "stop" | "link";

type ActiveTripProps = {
  accountId: string;
  trip: Trip;
  contact: Contact | undefined;
  kept: KeptOfHer;
  /** The address of the present link, or null when there is none or this tab does not know it. */
  link: string | null;
  now: number;
  signedOut: boolean;
  headingRef: RefObject<HTMLHeadingElement | null>;
  show: (trip: Trip | null) => Promise<void>;
  showWithLink: (trip: TripWithLink) => Promise<void>;
  onOutcome: (outcome: Outcome) => void;
  onEnd: () => void;
};

export function ActiveTrip({
  accountId,
  trip,
  contact,
  kept,
  link,
  now,
  signedOut,
  headingRef,
  show,
  showWithLink,
  onOutcome,
  onEnd,
}: ActiveTripProps) {
  const openEmergencyPanel = useOpenEmergencyPanel();
  const aboutOkId = useId();
  const arrival = Date.parse(trip.expected_arrival);
  const isLate = trip.status === "overdue" || arrival <= now;

  const { run, clear, results, isBusy } = useActions<Action>(onOutcome);

  // Once she has pressed "Stop sharing" or "Make a new link", no position is asked for or sent, whatever comes of the
  // request. With a new link she may be trying to cut somebody off from the old one.
  const press = usePress(trip.id);
  const wantsNewLink = press === "new link";
  const stopped = press !== null && !wantsNewLink;
  const addsPosition = trip.share_location && !press;
  const isKeptBack = trip.share_location && wantsNewLink;
  /**
   * Right now, and not as it was at the last render: she can have pressed in another tab. Also true once she has
   * pressed "Sign out" or taken the trip away.
   */
  const hasStopped = () => !kept.latest()?.known || readPress(trip.id) !== null;

  // The reply with a new link got lost, so there can be a link although the trip on the screen has none.
  const [mayHaveLink, setMayHaveLink] = useState(false);

  // A check-in is saved at once. Her position follows when the phone has found it, which can take long or fail. It
  // never goes before the check-in is saved: a page that says "saved" when nothing was would be worse than no page.
  const location = useLocation();
  const [position, setPosition] = useState<"not wanted" | "after the check-in" | "wanted">("not wanted");
  const tooRough = location.status === "ok" && location.accuracy !== null && location.accuracy > EXACT_ENOUGH;
  const found = position === "wanted" && !tooRough ? location.point : null;
  const notFound = position === "wanted" && (tooRough || !["idle", "asking", "ok"].includes(location.status));
  const isAdding = addsPosition && !isBusy("ok") && ((position === "wanted" && !notFound) || isBusy("position"));

  function addPosition(point: Point) {
    const failed = (error: ApiError) =>
      isUnclear(error)
        ? `Your check-in is saved, but we do not know whether your position is on the link. ${error.message}`
        : NOT_ADDED;
    run("position", failed, async (post) => {
      if (hasStopped()) return NOT_ADDED; // while this waited for its turn
      await show(await post<Trip>("/api/trips/checkin", { location: { lat: point.lat, lon: point.lon } }));
      return ADDED;
    });
  }

  useEffect(() => {
    if (!found) return;
    setPosition("not wanted");
    addPosition(found);
  }, [found]);

  // When she leaves, nobody sends the position that the phone still looks for, and so no request of it fails.
  const notFoundAt = useRef(Infinity);
  useEffect(() => {
    notFoundAt.current = notFound ? Date.now() : Infinity;
  }, [notFound]);
  const leave = useEffectEvent(() => {
    if (!trip.share_location || hasStopped() || position === "not wanted") return;
    if (Date.now() - notFoundAt.current >= READ_MS) return; // she has read it here
    const error = new ApiError("not_found", NOT_ADDED, 0);
    onOutcome({ press: "position", accountId, pressedAt: Date.now(), error });
  });
  useEffect(() => () => leave(), []);

  function checkIn() {
    run("ok", NOT_SAVED, async (post) => {
      clear("position"); // that was about the check-in before
      try {
        await show(await post<Trip>("/api/trips/checkin", {}));
      } catch (error) {
        setPosition("not wanted");
        throw error;
      }
      // She can have stopped sharing in the meantime.
      setPosition((before) => (before === "after the check-in" ? "wanted" : before));
      return `Your check-in is saved. ${NOBODY_SEES}`; // not shown when her position follows
    });
    const adds = trip.share_location && !hasStopped();
    setPosition(adds ? "after the check-in" : "not wanted");
    if (adds) location.request();
  }

  /** What to say about the last check-in that is saved. */
  function savedCheckIn() {
    if (isAdding) return "Your check-in is saved. Adding your position to the link.";
    if (notFound) return NOT_ADDED;
    const saved = whatWorked(results.position ?? results.ok);
    return isKeptBack && saved && saved !== ADDED ? KEPT_BACK : saved;
  }

  function addTime() {
    run("later", NOT_CHANGED, async (post) => {
      // Up to a whole minute, because that is what the page shows.
      const later = Math.ceil((Math.max(arrival, serverNow()) + 15 * MINUTE) / MINUTE) * MINUTE;
      await show(await post<Trip>("/api/trips/checkin", { expected_arrival: new Date(later).toISOString() }));
      return `Your arrival time is now ${timeOf(later)}.`;
    });
  }

  function arrive() {
    setPosition("not wanted");
    onEnd();
    run("arrived", NOT_ENDED, async (post) => {
      const ended = await unlessEnded(post<{ id: string }>("/api/trips/complete"));
      if (ended) forgetPress(ended.id);
      await show(null);
      return "";
    });
  }

  /** Ends the trip without an arrival, for example when her plans change. */
  function cancel() {
    setPosition("not wanted");
    onEnd();
    run("cancel", NOT_ENDED, async (post) => {
      const ended = await unlessEnded(post<{ id: string }>("/api/trips/cancel"));
      if (ended) forgetPress(ended.id);
      await show(null);
      return "";
    });
  }

  function stopSharing() {
    keepPress(trip.id, "stop");
    setPosition("not wanted"); // a position that is found from now on is not sent
    // The link and her last place go now, and not when an earlier action has its answer. What this one answers does not
    // count: the stop below comes last. It also ends a link that is made in between, and gives the page the newest state.
    if (isBusy()) api.post("/api/trips/stop-sharing", undefined, { signal: timeLimit() }).catch(() => {});
    run("stop", NOT_STOPPED, async (post) => {
      keepPress(trip.id, "stop"); // it also counts for a link that was made while this waited for its turn
      const unshared = await unlessEnded(post<Trip>("/api/trips/stop-sharing"));
      await show(unshared);
      if (unshared) forgetPress(unshared.id);
      clear("position"); // it can have been on its way when she pressed
      clear("link"); // whatever came of it, there is none now
      setMayHaveLink(false);
      return "The link no longer works.";
    });
  }

  function makeLink(shareLocation: boolean) {
    const replaces = trip.share_enabled || mayHaveLink;
    // An earlier press on "Stop sharing" stays, because it says more.
    const mine = press ?? "new link";
    if (replaces) keepPress(trip.id, mine);
    /** Not when she has pressed "Stop sharing" in the meantime. */
    const forgetMine = ({ id }: Trip) => readPress(id) === mine && forgetPress(id);
    setPosition("not wanted");
    let isAsked = false; // for the new link. Before that, the old one is stopped.
    const failed = (error: ApiError) =>
      notDone(
        isAsked || error.code === "not_found" // when the trip has ended, so has its link
          ? "There is no new link."
          : "There is no new link, and the old link may still work.",
        isAsked
          ? "We do not know whether there is a new link. If there is one, nobody has seen its address. " +
              (trip.share_enabled ? "The old link no longer works. " : "") +
              "Press again for a link that you can send."
          : "We do not know whether the old link still works, so we did not make a new one. " +
              "Look below before you press again.",
      )(error);
    run("link", failed, async (post) => {
      // The server makes no second link while there is one.
      if (replaces) {
        const unshared = await post<Trip>("/api/trips/stop-sharing");
        await show(unshared);
        forgetMine(unshared);
        clear("position"); // it was on the old link
      }
      isAsked = true;
      setMayHaveLink(false);
      const shared = await post<TripWithLink>("/api/trips/share", { share_location: shareLocation }).catch((error) => {
        setMayHaveLink(isUnclear(error));
        throw error;
      });
      forgetMine(shared);
      await showWithLink(shared);
      return trip.share_enabled ? "You have a new link. The old link no longer works." : "You have a new link.";
    });
  }

  // Not only in the results, because those are gone when she comes back from another page.
  const stopFailed = stopped && trip.share_enabled && !isBusy("stop") && {
    failed: true,
    text: signedOut
      ? "You pressed “Stop sharing”, but the link may still work. Sign in to stop sharing."
      : (results.stop?.text ?? "You pressed “Stop sharing”, but the link may still work. Press it again."),
  };
  const newLinkFailed = wantsNewLink && trip.share_enabled && !isBusy("link") && {
    failed: true,
    text: signedOut
      ? "You asked for a new link, but the old link may still work. Sign in to stop sharing."
      : (results.link?.text ??
        "You asked for a new link, but the old link may still work. Press “Make a new link” again, or stop sharing."),
  };

  return (
    <>
      <Card as="section" aria-labelledby="trip-heading">
        <h2 id="trip-heading" ref={headingRef} tabIndex={-1} className="text-2xl wrap-anywhere outline-none">
          Your trip to <span dir="auto">{trip.destination_name}</span>
        </h2>
        <p className="mt-2 text-lg font-semibold">
          Arrival at {timeOf(arrival)} {dayOf(arrival, now)}
        </p>
        <p className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1">
          <Badge tone={isLate ? "amber" : "neutral"}>
            {isLate ? `${duration(now - arrival)} late` : `in ${duration(arrival - now)}`}
          </Badge>
          {trip.last_checkin_at ? `Last check-in at ${whenOf(trip.last_checkin_at, now)}` : "No check-in yet"}
        </p>

        {!signedOut && (
          // Above everything that can be long, so that no fixed button of the app is over them on a small phone.
          <div className="mt-4 flex flex-wrap gap-3">
            <Button busy={isBusy("ok")} onClick={checkIn} aria-describedby={aboutOkId} className="w-full">
              <Icon name="check" />
              I'm OK
            </Button>
            <Button variant="secondary" busy={isBusy("arrived")} onClick={arrive} className="grow">
              I've arrived
            </Button>
            <Button variant="secondary" busy={isBusy("later")} onClick={addTime} className="grow">
              Add 15 minutes
            </Button>
            <Button variant="quiet" busy={isBusy("cancel")} onClick={cancel} className="grow">
              Cancel this trip
            </Button>
          </div>
        )}
        <Outcome
          worked={[savedCheckIn(), whatWorked(results.later)]}
          failures={[results.ok, results.position, results.later, results.arrived, results.cancel]}
        />
        {addsPosition && !signedOut && (location.status !== "ok" || tooRough) && (
          <div className="mt-2">
            {/* A rough position is not used here, so its age does not matter. The reason has to stay. */}
            <LocationMessage location={{ ...location, foundAt: null }}>
              To try again, press “I'm OK” once more.
            </LocationMessage>
          </div>
        )}

        {isLate && (
          // Without a text that changes each minute, or a screen reader would read it out again and again.
          <div role="alert" className="mt-4 flex flex-wrap gap-x-3 gap-y-1 rounded-card bg-amber-soft p-4 text-amber">
            <Icon name="alert" className="mt-0.5" />
            {/* With large text there is no room beside the sign, and this goes under it. */}
            <div className="min-w-0 grow basis-48 wrap-anywhere">
              <p className="font-semibold">Your arrival time has passed</p>
              <p>
                {trip.demo_notification?.status === "sent"
                  ? "SheRoute sent one email to your contact, and does not know whether it was read. "
                  : "SheRoute has told nobody. "}
                If someone should know, tell them yourself.
              </p>
            </div>
          </div>
        )}
        {!signedOut && (
          <div className="mt-3 space-y-2 text-sm">
            <p id={aboutOkId}>
              {addsPosition
                ? "“I'm OK” also puts your position on the link. Everyone who has the link can see it until your next " +
                  "position, until you stop sharing or until the trip ends. "
                : "“I'm OK” saves a check-in that nobody else sees. "}
              {stopFailed &&
                trip.share_location &&
                "You pressed “Stop sharing”, so your position does not go on the link any more. "}
              {isKeptBack &&
                "You asked for a new link, and the old one may still work, so your position does not go on it. "}
              “I'm OK” does not change your arrival time.
            </p>
            <p>“Add 15 minutes” changes it. “I've arrived” ends the trip and its link.</p>
          </div>
        )}
        {isLate && (
          <Button
            variant="danger"
            className="mt-4 w-full flex-wrap sm:w-auto"
            aria-haspopup="dialog"
            onClick={openEmergencyPanel}
          >
            <Icon name="phone" />
            Open emergency numbers
          </Button>
        )}
      </Card>

      <ShareTrip
        trip={trip}
        contact={contact}
        link={link}
        now={now}
        signedOut={signedOut}
        stopped={stopped}
        addsPosition={addsPosition}
        mayHaveLink={mayHaveLink}
        outcome={
          <Outcome
            worked={[whatWorked(results.stop), whatWorked(results.link)]}
            failures={[stopFailed || undefined, newLinkFailed || results.link]}
          />
        }
        isStopping={isBusy("stop")}
        isMaking={isBusy("link")}
        onStop={stopSharing}
        onMake={makeLink}
      />

      {(trip.notify_contact || trip.demo_notification) && (
        <OverdueAlert trip={trip} contact={contact} alertAt={arrival + ALERT_AFTER} now={now} />
      )}

      <Reminders />
    </>
  );
}

const whatWorked = (result: Result | undefined) => (result && !result.failed ? result.text : "");

/** A failure has its own place, so that something that works later does not hide it. */
function Outcome({ worked, failures }: { worked: string[]; failures: (Result | undefined)[] }) {
  return (
    <>
      <p role="status" className="mt-3 font-semibold text-mint empty:mt-0">
        {worked.filter(Boolean).join(" ")}
      </p>
      {failures.map(
        (result, place) =>
          result?.failed && (
            <p key={place} role="alert" className="mt-3 font-semibold text-red">
              {result.text}
            </p>
          ),
      )}
    </>
  );
}

type OverdueAlertProps = { trip: Trip; contact: Contact | undefined; alertAt: number; now: number };

/** What the server says about it, and nothing more: only "sent" means that an email went out. */
function OverdueAlert({ trip: { demo_notification: recorded }, contact, alertAt, now }: OverdueAlertProps) {
  const service = useAlertService();
  const willSend = service?.email_configured && contact?.email;
  return (
    <Card as="section" aria-labelledby="alert-heading">
      <h2 id="alert-heading" className="text-xl">
        Overdue alert
      </h2>
      <div role="status" className="mt-2">
        {recorded ? (
          <>
            <p className="font-semibold">{recorded.message}</p>
            <p>
              Recorded at {whenOf(recorded.recorded_at, now)}.{" "}
              {recorded.status === "sent"
                ? "SheRoute cannot see whether somebody has read it."
                : recorded.status === "pending"
                  ? "This page shows here when that has changed."
                  : "Nobody was contacted. If someone should know, tell them yourself."}
            </p>
          </>
        ) : (
          <>
            <p className="font-semibold">
              {willSend ? (
                <>
                  Email to <span dir="auto">{contact.name}</span> if you are late
                </>
              ) : (
                "Demo. Nobody is contacted."
              )}
            </p>
            <p>
              {alertAt > now
                ? `If this trip is still open at ${whenOf(alertAt, now)}, `
                : `The time for it was ${whenOf(alertAt, now)}. Soon `}
              {willSend ? "SheRoute sends one email" : "this page will say that no message was sent"}. “I'm OK” does not
              stop it. “Add 15 minutes” makes it later, and “I've arrived” or “Cancel this trip” ends it.
            </p>
          </>
        )}
      </div>
    </Card>
  );
}

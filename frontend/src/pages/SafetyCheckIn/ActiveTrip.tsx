import { type RefObject, useEffect, useId, useState } from "react";

import { Badge } from "../../components/common/Badge";
import { Button } from "../../components/common/Button";
import { Card } from "../../components/common/Card";
import { useOpenEmergencyPanel } from "../../components/common/EmergencyPanel";
import { Icon } from "../../components/common/Icon";
import { LocationMessage } from "../../components/maps/LocationMessage";
import { useLocation } from "../../hooks/useLocation";
import type { Point } from "../../services/area";
import { serverNow } from "../../services/clock";
import { dayOf, duration, timeOf, whenOf } from "../../services/karachi-time";
import { ShareTrip } from "./ShareTrip";
import { Reminders } from "./StartForm";
import type { Contact, Trip, TripWithLink } from "./trip";
import { post, useActions } from "./useActions";

const MINUTE = 60_000;
const ALERT_AFTER = 15 * MINUTE; // as in backend/services/trip_service.py

/**
 * The link shows a place without saying how exact it is, so a rougher position would mislead. In metres, the same as
 * in `LocationMessage`, which tells her that the position is rough.
 */
const EXACT_ENOUGH = 500;

type ActiveTripProps = {
  trip: Trip;
  contact: Contact | undefined;
  /** The address of the present link, or null when there is none or this tab does not know it. */
  link: string | null;
  now: number;
  signedOut: boolean;
  headingRef: RefObject<HTMLHeadingElement | null>;
  show: (trip: Trip | null) => Promise<void>;
  showWithLink: (trip: TripWithLink) => Promise<void>;
  refresh: () => void;
  onEnd: () => void;
};

export function ActiveTrip({
  trip,
  contact,
  link,
  now,
  signedOut,
  headingRef,
  show,
  showWithLink,
  refresh,
  onEnd,
}: ActiveTripProps) {
  const openEmergencyPanel = useOpenEmergencyPanel();
  const aboutOkId = useId();
  const arrival = Date.parse(trip.expected_arrival);
  const isLate = trip.status === "overdue" || arrival <= now;

  const { run, result, isBusy } = useActions<"ok" | "position" | "later" | "arrived" | "stop" | "link">(refresh);

  // A check-in is saved at once. Her position follows when the phone has found it, which can take long or fail. It
  // never goes before the check-in is saved: a page that says "saved" when nothing was would be worse than no page.
  const location = useLocation();
  const [position, setPosition] = useState<"not wanted" | "after the check-in" | "wanted">("not wanted");
  const tooRough = location.status === "ok" && location.accuracy !== null && location.accuracy > EXACT_ENOUGH;
  const found = position === "wanted" && !tooRough ? location.point : null;
  const notFound = position === "wanted" && (tooRough || !["idle", "asking", "ok"].includes(location.status));

  function addPosition(point: Point) {
    // Without a reply, the server can have got it all the same.
    run("position", "Your check-in is saved, but we do not know whether your position is on the link.", async () => {
      await show(await post<Trip>("/api/trips/checkin", { location: { lat: point.lat, lon: point.lon } }));
      return "Your check-in is saved, and your position is on the link.";
    });
  }

  useEffect(() => {
    if (!found) return;
    setPosition("not wanted");
    addPosition(found);
  }, [found]);

  function checkIn() {
    run("ok", "Your check-in was not saved.", async () => {
      try {
        await show(await post<Trip>("/api/trips/checkin", {}));
      } catch (error) {
        setPosition("not wanted");
        throw error;
      }
      // She can have stopped sharing in the meantime.
      setPosition((before) => (before === "after the check-in" ? "wanted" : before));
      return "Your check-in is saved.";
    });
    if (!trip.share_location) return;
    setPosition("after the check-in");
    location.request();
  }

  function addTime() {
    run("later", "Your arrival time was not changed.", async () => {
      // Up to a whole minute, because that is what the page shows.
      const later = Math.ceil((Math.max(arrival, serverNow()) + 15 * MINUTE) / MINUTE) * MINUTE;
      await show(await post<Trip>("/api/trips/checkin", { expected_arrival: new Date(later).toISOString() }));
      return `Your arrival time is now ${timeOf(later)}.`;
    });
  }

  function arrive() {
    setPosition("not wanted");
    onEnd();
    run("arrived", "Your trip did not end.", async () => {
      await post("/api/trips/complete");
      await show(null);
      return "";
    });
  }

  function stopSharing() {
    setPosition("not wanted"); // a position that is found from now on is not sent
    run("stop", "We could not stop sharing, so the link may still work.", async () => {
      await show(await post<Trip>("/api/trips/stop-sharing"));
      return "The link no longer works.";
    });
  }

  function makeLink(shareLocation: boolean) {
    setPosition("not wanted");
    run("link", "There is no new link.", async () => {
      if (trip.share_enabled) await show(await post<Trip>("/api/trips/stop-sharing"));
      await showWithLink(await post<TripWithLink>("/api/trips/share", { share_location: shareLocation }));
      return trip.share_enabled ? "You have a new link. The old link no longer works." : "You have a new link.";
    });
  }

  const aboutSharing = result?.name === "stop" || result?.name === "link";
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

        {isLate && (
          // Without a text that changes each minute, or a screen reader would read it out again and again.
          <div role="alert" className="mt-4 flex gap-3 rounded-card bg-amber-soft p-4 text-amber">
            <Icon name="alert" className="mt-0.5" />
            <div>
              <p className="font-semibold">Your arrival time has passed</p>
              <p>SheRoute has told nobody. If someone should know, tell them yourself.</p>
            </div>
          </div>
        )}

        {!signedOut && (
          // The two that matter most come first, so that no fixed button of the app is over them on a phone.
          <div className="mt-4 grid gap-3 sm:grid-cols-3">
            <Button busy={isBusy("ok")} onClick={checkIn} aria-describedby={aboutOkId}>
              <Icon name="check" />
              I'm OK
            </Button>
            <Button variant="secondary" busy={isBusy("arrived")} onClick={arrive}>
              I've arrived
            </Button>
            <Button variant="secondary" busy={isBusy("later")} onClick={addTime}>
              Add 15 minutes
            </Button>
          </div>
        )}
        <Outcome result={aboutSharing ? null : result} />
        {trip.share_location && !signedOut && (location.status !== "ok" || tooRough) && (
          <div className="mt-2">
            {notFound && <p className="font-semibold">Your position was not added to the link.</p>}
            <LocationMessage location={location}>To try again, press “I'm OK” once more.</LocationMessage>
          </div>
        )}
        {!signedOut && (
          <div className="mt-3 space-y-2 text-sm">
            <p id={aboutOkId}>
              {trip.share_location &&
                "“I'm OK” also puts your position on the link. Everyone who has the link can see it until your next " +
                  "position, until you stop sharing or until the trip ends. "}
              “I'm OK” does not change your arrival time.
            </p>
            <p>“Add 15 minutes” changes it. “I've arrived” ends the trip and its link.</p>
          </div>
        )}
        {isLate && (
          <Button variant="danger" className="mt-4 w-full sm:w-auto" aria-haspopup="dialog" onClick={openEmergencyPanel}>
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
        outcome={<Outcome result={aboutSharing ? result : null} />}
        isStopping={isBusy("stop")}
        isMaking={isBusy("link")}
        onStop={stopSharing}
        onMake={makeLink}
      />

      {(trip.notify_contact || trip.demo_notification) && (
        <SimulatedAlert trip={trip} contact={contact} alertAt={arrival + ALERT_AFTER} now={now} />
      )}

      <Reminders />
    </>
  );
}

function Outcome({ result }: { result: { text: string; failed: boolean } | null }) {
  return (
    <>
      <p role="status" className="mt-3 font-semibold text-mint empty:mt-0">
        {result && !result.failed && result.text}
      </p>
      {result?.failed && (
        <p role="alert" className="mt-3 font-semibold text-red">
          {result.text}
        </p>
      )}
    </>
  );
}

type SimulatedAlertProps = { trip: Trip; contact: Contact | undefined; alertAt: number; now: number };

/** Nothing here may read as if somebody had been told. */
function SimulatedAlert({ trip: { demo_notification: recorded }, contact, alertAt, now }: SimulatedAlertProps) {
  return (
    <Card as="section" aria-labelledby="alert-heading">
      <h2 id="alert-heading" className="text-xl">
        Simulated alert
      </h2>
      <div role="status" className="mt-2">
        {recorded ? (
          <>
            <p className="font-semibold">{recorded.message}</p>
            <p>
              Recorded at {whenOf(recorded.recorded_at, now)}. This was only a demonstration. Nobody was contacted, and
              nobody will be.
            </p>
          </>
        ) : (
          <>
            <p className="font-semibold">Simulated. Nobody is contacted.</p>
            <p>
              {alertAt > now
                ? `If this trip is still open at ${whenOf(alertAt, now)}, this page will say that no message was sent`
                : `The time for it was ${whenOf(alertAt, now)}. This page will soon say that no message was sent`}
              {contact && (
                <>
                  {" "}
                  to <span dir="auto">{contact.name}</span>
                </>
              )}
              . “I'm OK” does not stop it. “Add 15 minutes” makes it later, and “I've arrived” ends it.
            </p>
          </>
        )}
      </div>
    </Card>
  );
}

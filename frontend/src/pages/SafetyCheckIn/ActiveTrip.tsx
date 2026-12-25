import { type RefObject, useEffect, useState } from "react";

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

/** The link shows a place without saying how exact it is, so a rougher position than this would mislead. In metres. */
const EXACT_ENOUGH = 1_000;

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
  const arrival = Date.parse(trip.expected_arrival);
  const isLate = trip.status === "overdue" || arrival <= now;

  const { run, result, isBusy } = useActions<"ok" | "position" | "later" | "arrived" | "stop" | "link">(refresh);

  // A check-in is saved at once. Her position follows when the phone has found it, which can take long or fail.
  const location = useLocation();
  const [wantsPosition, setWantsPosition] = useState(false);
  const tooRough = location.status === "ok" && location.accuracy !== null && location.accuracy > EXACT_ENOUGH;
  const found = wantsPosition && !tooRough ? location.point : null;
  const notFound = wantsPosition && (tooRough || !["idle", "asking", "ok"].includes(location.status));

  function addPosition(point: Point) {
    run("position", "Your check-in is saved, but your position was not added to the link.", async () => {
      await show(await post<Trip>("/api/trips/checkin", { location: { lat: point.lat, lon: point.lon } }));
      return "Your check-in is saved, and your position is on the link.";
    });
  }

  useEffect(() => {
    if (!found) return;
    setWantsPosition(false);
    addPosition(found);
  }, [found]);

  function checkIn() {
    run("ok", "Your check-in was not saved.", async () => {
      await show(await post<Trip>("/api/trips/checkin", {}));
      return "Your check-in is saved.";
    });
    if (!trip.share_location) return;
    setWantsPosition(true);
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
    setWantsPosition(false);
    onEnd();
    run("arrived", "Your trip did not end.", async () => {
      await post("/api/trips/complete");
      await show(null);
      return "";
    });
  }

  function stopSharing() {
    setWantsPosition(false); // a position that is found from now on is not sent
    run("stop", "Sharing did not stop, and the link still works.", async () => {
      await show(await post<Trip>("/api/trips/stop-sharing"));
      return "The link no longer works.";
    });
  }

  function makeLink(shareLocation: boolean) {
    setWantsPosition(false);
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

        {/* Always there, so that a screen reader reads it out when the text arrives. */}
        <div role="alert">
          {isLate && (
            <div className="mt-4 flex gap-3 rounded-card bg-amber-soft p-4 text-amber">
              <Icon name="alert" className="mt-0.5" />
              <div>
                <p className="font-semibold">Your arrival time has passed</p>
                <p>
                  Have you arrived, or do you need more time? SheRoute has told nobody that you are late. If someone
                  should know, tell them yourself.
                </p>
              </div>
            </div>
          )}
        </div>

        {!signedOut && (
          <div className="mt-4 grid gap-3 sm:grid-cols-3">
            <Button busy={isBusy("ok")} onClick={checkIn}>
              <Icon name="check" />
              I'm OK
            </Button>
            <Button variant="secondary" busy={isBusy("later")} onClick={addTime}>
              Add 15 minutes
            </Button>
            <Button variant="secondary" busy={isBusy("arrived")} onClick={arrive}>
              I've arrived
            </Button>
          </div>
        )}
        <Outcome result={aboutSharing ? null : result} />
        {notFound && (
          <div className="mt-2">
            <p className="font-semibold">Your position was not added to the link.</p>
            <LocationMessage location={location} />
          </div>
        )}
        {wantsPosition && location.status === "asking" && (
          <p role="status" className="mt-2">
            Looking for your position, to add it to the link. Your browser may ask you first.
          </p>
        )}
        {!signedOut && (
          <p className="mt-3 text-sm">
            “I'm OK” does not change your arrival time. “Add 15 minutes” does. “I've arrived” ends the trip and its link.
          </p>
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
        <p role="alert" className="font-semibold text-red">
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
              If this trip is still open at {whenOf(alertAt, now)}, this page will say that no message was sent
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

import { type SubmitEvent, useRef, useState } from "react";
import { Link } from "react-router";

import { Button } from "../../components/common/Button";
import { Card } from "../../components/common/Card";
import { Field } from "../../components/common/Field";
import { PlaceSearch } from "../../components/maps/PlaceSearch";
import { useAlertService } from "../../hooks/useAlertService";
import type { Outcome } from "../../hooks/useOutcome";
import { serverNow } from "../../services/clock";
import { dayOf, duration, nextTime, timeOf } from "../../services/uk-time";
import type { Draft } from "./kept";
import type { Contact, TripWithLink } from "./trip";
import { notDone, useActions } from "./useActions";

type StartFormProps = {
  draft: Draft;
  contacts: Contact[] | undefined;
  contactsFailed: boolean;
  now: number;
  signedOut: boolean;
  onChange: (changes: Partial<Draft>) => void;
  onReloadContacts: () => void;
  onStarted: (trip: TripWithLink) => Promise<void>;
  onOutcome: (outcome: Outcome) => void;
};

/** What she types is in `draft`, above everything that can load again. */
export function StartForm({
  draft,
  contacts,
  contactsFailed,
  now,
  signedOut,
  onChange,
  onReloadContacts,
  onStarted,
  onOutcome,
}: StartFormProps) {
  const { destination, arrival } = draft;
  const alertService = useAlertService();
  const sendsEmail = alertService?.email_configured ?? false;
  const [tried, setTried] = useState(false);
  const { run, results, isBusy } = useActions<"start">(onOutcome);
  const place = useRef<HTMLInputElement>(null);
  const time = useRef<HTMLInputElement>(null);
  const contactField = useRef<HTMLSelectElement>(null);
  const alertField = useRef<HTMLInputElement>(null);

  // What the form shows is what it sends, so a contact that is not in the list counts as none.
  const contact = contacts?.find(({ id }) => id === draft.contactId);
  const passed = arrival !== null && arrival <= now;
  const needsContact = tried && draft.simulatedAlert && !contact;

  function start(event: SubmitEvent) {
    event.preventDefault();
    setTried(true);
    if (!destination) return place.current?.focus();
    if (arrival === null || arrival <= serverNow()) return time.current?.focus();
    if (draft.simulatedAlert && !contact) return (contactField.current ?? alertField.current)?.focus();
    const failed = notDone(
      "The trip did not start.",
      "We do not know whether the trip started. If it did, it shows up here in a moment. " +
        (draft.share ? "It can then have a link that you cannot see: make a new one or stop sharing. " : "") +
        "If it does not, press “Start trip” again.",
    );
    run("start", failed, async (post) => {
      const { name, lat, lon } = destination;
      await onStarted(
        await post<TripWithLink>("/api/trips/start", {
          destination_name: name,
          destination: { lat, lon },
          expected_arrival: new Date(arrival).toISOString(),
          share_enabled: draft.share,
          share_location: draft.shareLocation,
          notify_contact: draft.simulatedAlert,
          contact_id: contact?.id ?? null,
        }),
      );
      return "";
    });
  }

  return (
    <Card as="section" aria-labelledby="start-heading">
      <h2 id="start-heading" className="text-2xl">
        Start a trip
      </h2>
      <form noValidate onSubmit={start} className="mt-4 space-y-6">
        <PlaceSearch
          label="Where are you going?"
          hint="Choose a place from the list. If yours is not in it, choose one close by."
          text={draft.search}
          onTextChange={(search) =>
            // Another text is another place, until she chooses it from the list.
            onChange({ search, destination: search === destination?.name ? destination : null })
          }
          onSelect={({ name, name_en, lat, lon }) => {
            const chosen = { name: name_en ?? name, lat, lon };
            onChange({ search: chosen.name, destination: chosen });
          }}
          error={tried && !destination ? "Choose a place from the list first." : undefined}
          inputRef={place}
        />

        <div>
          <Field
            ref={time}
            type="time"
            label="When do you expect to arrive?"
            hint={`Time in Leeds, where it is ${timeOf(now)} now. It can be up to 24 hours from now.`}
            value={draft.time}
            onChange={({ target: { value } }) =>
              onChange({ time: value, arrival: value ? nextTime(value, serverNow()) : null })
            }
            error={
              passed
                ? `${timeOf(arrival)} has passed. Choose a later time.`
                : tried && arrival === null && "Choose a time."
            }
          />
          <p role="status" className="mt-1.5 font-semibold empty:mt-0">
            {arrival !== null &&
              !passed &&
              `Arrival at ${timeOf(arrival)} ${dayOf(arrival, now)}. That is in ${duration(arrival - now)}.`}
          </p>
        </div>

        {contacts?.length ? (
          <Field
            as="select"
            ref={contactField}
            label="Trusted contact (optional)"
            hint="The number is filled in when you send your link yourself."
            value={contact?.id ?? ""}
            onChange={({ target }) => onChange({ contactId: target.value })}
            error={needsContact && "Choose a contact, or turn the overdue alert off."}
          >
            <option value="">Nobody</option>
            {contacts.map(({ id, name }) => (
              <option key={id} value={id}>
                {name}
              </option>
            ))}
          </Field>
        ) : (
          <div>
            <p className="font-semibold">Trusted contact (optional)</p>
            {contacts ? (
              <p className="text-sm">
                You have no contacts yet. A trip works without one.{" "}
                <Link
                  to="/app/settings"
                  className="font-semibold underline decoration-berry decoration-2 underline-offset-4"
                >
                  Add a contact in Settings
                </Link>
                . What you filled in here stays.
              </p>
            ) : contactsFailed ? (
              <>
                <p role="status" className="text-sm text-amber">
                  Your contacts did not load. A trip works without one.
                </p>
                <Button variant="quiet" className="-ml-4" onClick={onReloadContacts}>
                  Load the contacts again
                </Button>
              </>
            ) : (
              <p className="text-sm">Loading your contacts</p>
            )}
          </div>
        )}

        <fieldset className="space-y-3">
          <legend className="mb-1 font-semibold">Off, unless you turn it on</legend>
          <Field
            type="checkbox"
            label="Share this trip with a link"
            hint="Everyone who has the link can see your destination, your arrival time and whether you are late. You send it yourself."
            checked={draft.share}
            onChange={({ target: { checked } }) =>
              onChange({ share: checked, shareLocation: checked && draft.shareLocation })
            }
          />
          <Field
            type="checkbox"
            label="Share my location when I check in"
            hint={
              <>
                {POSITION_ON_LINK}
                {!draft.share && " For this, turn on the link first."}
              </>
            }
            disabled={!draft.share}
            checked={draft.shareLocation}
            onChange={({ target: { checked } }) => onChange({ shareLocation: checked })}
          />
          <Field
            ref={alertField}
            type="checkbox"
            label={sendsEmail ? "Email my contact if I am 15 minutes late" : "Overdue alert (demo)"}
            hint={
              sendsEmail ? (
                <>
                  One email with your name, your destination and your arrival time. {alertService!.plain}
                  {contact && !contact.email && (
                    <strong> {contact.name} has no email address yet, so nothing would be sent.</strong>
                  )}
                </>
              ) : (
                <>
                  <strong>Nobody is contacted.</strong>{" "}
                  {alertService?.plain ?? "It only records on this page that you are late."}
                </>
              )
            }
            checked={draft.simulatedAlert}
            onChange={({ target: { checked } }) => onChange({ simulatedAlert: checked })}
            error={needsContact && !contacts?.length && "The overdue alert needs a contact. Turn it off, or add one."}
          />
        </fieldset>

        <Reminders />

        {signedOut ? (
          <p className="font-semibold">Sign in to start this trip.</p>
        ) : (
          <Button type="submit" busy={isBusy("start")} className="w-full sm:w-auto">
            Start trip
          </Button>
        )}
        {results.start?.failed && (
          <p role="alert" className="font-semibold text-red">
            {results.start.text}
          </p>
        )}
      </form>
    </Card>
  );
}

/** Not shown during a trip: "I'm OK" and "I've arrived" are then on the first screen of a phone. */
export function Intro() {
  return (
    <p>
      Say where you are going and when you expect to arrive. When that time has passed, SheRoute shows you a text at
      the top of the page, without a sound. You share your trip yourself, from your own phone. Nobody at SheRoute
      watches it.
    </p>
  );
}

/** For every switch that shares her position. */
export const POSITION_ON_LINK =
  "Your position goes on the link each time you press “I'm OK”, and at no other time. Everyone who has the link can " +
  "see it until your next position, until you stop sharing or until the trip ends.";

/**
 * Shown before the trip and during it. The other pages of the app know the trip only from this page, and only in the
 * same tab, so this promises no more.
 */
export function Reminders() {
  return (
    <p className="rounded-control bg-amber-soft px-4 py-3 text-amber">
      The reminder is a text at the top of the page, without a sound. You see it only while you look at SheRoute in this
      tab: not in another app, and not on a locked phone. When you load SheRoute again or sign in again, open this page
      first. SheRoute is not an emergency service.
    </p>
  );
}

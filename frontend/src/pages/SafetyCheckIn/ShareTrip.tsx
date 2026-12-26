import { type ReactNode, useRef, useState } from "react";

import { Button, buttonClass } from "../../components/common/Button";
import { Card } from "../../components/common/Card";
import { Field } from "../../components/common/Field";
import { Icon } from "../../components/common/Icon";
import { whenOf } from "../../services/karachi-time";
import { POSITION_ON_LINK } from "./StartForm";
import type { Contact, Trip } from "./trip";
import { useFocusAfter } from "./useFocusAfter";

type ShareTripProps = {
  trip: Trip;
  contact: Contact | undefined;
  link: string | null;
  now: number;
  signedOut: boolean;
  /** She pressed "Stop sharing", and it is not certain that the link is gone. */
  stopped: boolean;
  /** Her next check-in can put a position on the link. */
  addsPosition: boolean;
  /** There can be a link that this page does not know. */
  mayHaveLink: boolean;
  /** How the last press in this part went. */
  outcome: ReactNode;
  isStopping: boolean;
  isMaking: boolean;
  onStop: () => void;
  onMake: (shareLocation: boolean) => void;
};

export function ShareTrip({
  trip,
  contact,
  link,
  now,
  signedOut,
  stopped,
  addsPosition,
  mayHaveLink,
  outcome,
  isStopping,
  isMaking,
  onStop,
  onMake,
}: ShareTripProps) {
  const heading = useRef<HTMLHeadingElement>(null);
  useFocusAfter(!trip.share_enabled ? "off" : link ? "link" : "unknown link", heading);

  return (
    <Card as="section" aria-labelledby="share-heading" className="wrap-anywhere">
      <h2 id="share-heading" ref={heading} tabIndex={-1} className="text-xl outline-none">
        Share this trip
      </h2>
      {outcome}
      {trip.share_enabled ? (
        <div className="mt-2 space-y-4">
          <div className="space-y-2">
            <p className="font-semibold">Link made at {whenOf(trip.shared_since!, now)}</p>
            {/* She must notice when someone who had her phone has replaced the link. */}
            {!link && (
              <p>
                SheRoute cannot show the address of this link again, because it shows an address only once. You see this
                for your own link too, for example after you sign out, load the page again or use another device, or when
                the address got lost on a weak network. Whoever has the link can still open it. If you did not make a link
                at the time above, {signedOut && "sign in to "}stop sharing.
              </p>
            )}
            <WhatTheLinkShows trip={trip} now={now} addsPosition={addsPosition} />
          </div>
          {link && <SendLink url={link} contact={contact} />}
          {!signedOut && (
            <div className="flex flex-wrap gap-3">
              <Button variant="secondary" busy={isStopping} onClick={onStop}>
                Stop sharing
              </Button>
              {!link && !stopped && (
                <Button variant="secondary" busy={isMaking} onClick={() => onMake(trip.share_location)}>
                  Make a new link
                </Button>
              )}
            </div>
          )}
          {!link && !signedOut && !stopped && (
            <p className="text-sm">
              Make a new link if you want to send one, or stop sharing. With a new link, the old one stops working.
            </p>
          )}
        </div>
      ) : (
        <div className="mt-2 space-y-3">
          {!mayHaveLink && <p>Nobody can see this trip, because it has no link.</p>}
          {!signedOut && <MakeLink isMaking={isMaking} onMake={onMake} />}
        </div>
      )}
    </Card>
  );
}

type WhatTheLinkShowsProps = { trip: Trip; now: number; addsPosition: boolean };

function WhatTheLinkShows({ trip: { share_location, last_location }, now, addsPosition }: WhatTheLinkShowsProps) {
  const lastPlace = last_location && `The link shows where you were at ${whenOf(last_location.at, now)}.`;
  return (
    <p>
      Everyone who has the link sees your destination, your arrival time and whether you are late.{" "}
      {!share_location
        ? "It never shows your position or your check-ins."
        : !addsPosition
          ? `${lastPlace ?? "There is no position on it."} No new position is added.`
          : lastPlace
            ? `${lastPlace} It changes with your next position. A check-in without a position is not on it.`
            : "Your position is added when you press “I'm OK”. There is none on it yet."}
    </p>
  );
}

function MakeLink({ isMaking, onMake }: { isMaking: boolean; onMake: (shareLocation: boolean) => void }) {
  const [shareLocation, setShareLocation] = useState(false);
  return (
    <>
      <Field
        type="checkbox"
        label="Share my location when I check in"
        hint={POSITION_ON_LINK}
        checked={shareLocation}
        onChange={({ target }) => setShareLocation(target.checked)}
      />
      <Button variant="secondary" busy={isMaking} onClick={() => onMake(shareLocation)}>
        Make a link
      </Button>
    </>
  );
}

/** SheRoute sends nothing itself. These buttons open her own apps, and she sees the whole text here first. */
function SendLink({ url, contact }: { url: string; contact: Contact | undefined }) {
  const [copied, setCopied] = useState("");
  const message = `This link shows my trip on SheRoute: ${url}`;
  const body = encodeURIComponent(message);
  const phone = contact?.phone ?? "";
  const to = phone && contact && (
    <>
      {" "}
      to <span dir="auto">{contact.name}</span>
    </>
  );

  async function copy() {
    try {
      await navigator.clipboard.writeText(url);
      setCopied("The link is copied.");
    } catch {
      setCopied("Your browser did not let us copy. Press on the link above to select it, and copy it yourself.");
    }
  }

  return (
    <div className="space-y-3">
      <Field
        label="Link to this trip"
        hint="Send it before you close or reload SheRoute. It shows this address only once."
        readOnly
        value={url}
        onFocus={({ target }) => target.select()}
      />
      <div className="flex flex-wrap gap-3">
        <Button onClick={copy}>
          <Icon name="copy" />
          Copy link
        </Button>
        {/* `?&body=` is understood by both iPhone and Android. */}
        <a href={`sms:${phone}?&body=${body}`} className={buttonClass("secondary")}>
          <span>Text message{to}</span>
        </a>
        <a
          href={`https://wa.me/${phone.replace("+", "")}?text=${body}`}
          target="_blank"
          rel="noreferrer"
          className={buttonClass("secondary")}
        >
          <span>
            WhatsApp{to} <span className="sr-only">(opens in a new tab)</span>
          </span>
        </a>
      </div>
      <p role="status" className="font-semibold empty:hidden">
        {copied}
      </p>
      <div className="text-sm">
        <p>SheRoute sends nothing. You press send in your own app, and this is the whole text:</p>
        <p className="mt-1 rounded-control bg-pearl px-3 py-2 wrap-anywhere">{message}</p>
        <p className="mt-2">
          As soon as you press “WhatsApp”, WhatsApp sees this text{phone && " and the phone number"}, and the history of
          your browser can keep {phone ? "them" : "it"}.
        </p>
      </div>
    </div>
  );
}

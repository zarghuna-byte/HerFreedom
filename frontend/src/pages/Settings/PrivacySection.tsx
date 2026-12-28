import type { ReactNode } from "react";

import { Card } from "../../components/common/Card";

type Entry = { title: string; what: ReactNode; why: ReactNode; until: ReactNode };

/**
 * Each sentence describes what the code does. When the code changes, change the sentence too.
 * `Privacy.test.tsx` checks the facts that matter most.
 */
const STORED: Entry[] = [
  {
    title: "Your account",
    what: "Your name, your email address, if route history is on, and if you are a moderator. The password itself is not stored, only a value that the server uses to check it.",
    why: "To sign you in.",
    until: "Until you delete the account.",
  },
  {
    title: "Your sign-in",
    what: "One cookie in this browser. The server keeps a check value of it, and no name of your device and no internet address.",
    why: "So that you do not type your password on every page.",
    until: "7 days after signing in, or until you sign out. The server deletes its entry some time after the 7 days.",
  },
  {
    title: "Trusted contacts",
    what: "The name, and the phone number and email address if you type them.",
    why: "So that you can choose a person for a trip. SheRoute writes to them only when you turn on the overdue alert for a trip, and only when email is set up on this server.",
    until: "Until you delete the contact or the account.",
  },
  {
    title: "Trips in Safety Check-in",
    what: "The destination, the times, if you arrived, the contact that you chose, what came of its overdue alert and your last check-in. A place from a check-in is saved only when you share your location, and only the last one. Of the trip link, only a value that the server uses to check it.",
    why: "To show your trip to you, and to the people who have your trip link.",
    until:
      "The place of a check-in is deleted when you stop sharing or the trip ends, and the last check-in when the trip ends. The rest is deleted 30 days after that. A trip that you do not end closes 12 hours after its arrival time. When you delete the account, its trips are deleted at once.",
  },
  {
    title: "Route history",
    what: "Only while route history is on: your last 10 routes, each with the exact start and destination and their names, how you travel, what matters most to you, how many options there were, and the time. The start can be the place where you were.",
    why: "So that you can see what you compared.",
    until: "Until you turn route history off or delete the account.",
  },
  {
    title: "Community reports",
    what: "What happened, an area of about 250 m, the date, a time band, your text, the day that you sent it and what the moderator decided. If too many reports came from one internet address, a mark for that, but not the address. A report is not linked to an account, also when you are signed in. So you cannot see it again or take it back.",
    why: "So that a moderator can check it, and so that others can see where people report problems. Others may download and reuse what everyone can see of a report, if they name SheRoute as the source (licence CC BY 4.0). Only moderators and whoever runs SheRoute can read the text.",
    until:
      "The text is deleted 30 days after the decision, or after 90 days without one. The day that you sent it goes too, and of the date only the month is kept. The rest stays. Copies that others have downloaded cannot be taken back.",
  },
];

const NOT_STORED = [
  "What you write to Rumi, and the numbers of the routes on your screen that go with it. They are used for the answer and then forgotten.",
  "Places that you search for, and routes that you compare while route history is off.",
  "Your location when you look for help near you.",
];

/** What this site stores about its visitors, for how long, and what others can see. */
export function PrivacySection() {
  return (
    <section id="privacy" aria-labelledby="privacy-title" className="scroll-mt-6 border-t border-rose pt-8">
      <h2 id="privacy-title" tabIndex={-1} className="text-3xl outline-none">
        What SheRoute stores
      </h2>
      <p className="mt-2 max-w-prose">This is about everyone who uses SheRoute, with or without an account.</p>

      <div className="mt-6 gap-5 space-y-5 lg:columns-2">
        {STORED.map(({ title, what, why, until }) => (
          <Card key={title} className="break-inside-avoid">
            <h3 className="text-xl">{title}</h3>
            <dl className="mt-3 space-y-3">
              <Fact name="What">{what}</Fact>
              <Fact name="Why">{why}</Fact>
              <Fact name="How long">{until}</Fact>
            </dl>
          </Card>
        ))}
      </div>

      <div className="mt-10 grid gap-x-12 gap-y-8 lg:grid-cols-2">
        <Part title="Not stored">
          <ul className="list-disc space-y-1.5 pl-5">
            {NOT_STORED.map((text) => (
              <li key={text}>{text}</li>
            ))}
          </ul>
        </Part>
        <Part title="Kept in memory for a short time">
          <p>
            Against abuse, the server counts how often an internet address does some things, for example signing in or
            sending a report. These counts are only in the server’s memory. They are not in the database, and they are
            gone when the server starts again.
          </p>
        </Part>
        <Part title="How your position is found">
          <p>
            SheRoute asks for your location only after you press a button, and you can say no. Then your browser finds
            your position, not SheRoute. To do that, a browser or a phone may ask a service of its maker, for example
            Google or Apple, and send it the names of Wi-Fi networks nearby. SheRoute cannot see or change this.
          </p>
        </Part>
        <Part title="What OpenStreetMap can see">
          <p>
            Map pictures come from OpenStreetMap’s servers. They see your IP address, the area that you are looking at,
            and that the request comes from SheRoute’s address. A directions link opens openstreetmap.org, so that site
            also sees your destination. When your trip link shows your last place, its page has a link to
            openstreetmap.org too. When somebody presses it, that site sees the place.
          </p>
        </Part>
        <Part title="What WhatsApp can see">
          <p>
            In Safety Check-in, the WhatsApp button opens wa.me, a site of WhatsApp. Its address then holds your trip
            link and, if your contact has one, the phone number. WhatsApp sees these and your IP address, also when you
            do not send the message. The “Text message” button gives the link and the number to the app on this device
            that sends text messages.
          </p>
        </Part>
        <Part title="What an overdue email shows">
          <p>
            When you turn on the overdue alert and email is set up, one email goes to your contact if the trip is still
            open 15 minutes after your arrival time. It has your name, your destination and the arrival time, and no
            position. The mail services on the way can read it, and SheRoute cannot take it back.
          </p>
        </Part>
        <Part title="Research data">
          <p>
            The surveys of ONS and DfT are published totals without names or places. The road-collision records of
            STATS19 are public and are about traffic. None of these is joined to an account.
          </p>
        </Part>
        <Part title="On this phone or computer">
          <p>SheRoute keeps the sign-in cookie here and, until you close the tab, how far you scrolled on a page.</p>
          <p className="mt-2">
            When you press “Stop sharing” or “Make a new link”, or “Make a link” again after a reply got lost, SheRoute
            keeps here which button that was and the ID of the trip, until it sees that the link is gone. This can stay
            after the trip has ended, after you sign out and after you delete your account.
          </p>
          <p className="mt-2">
            Your browser keeps its own history. It can show that you opened SheRoute, where a directions link or a map
            link went, a trip link that you opened, and the trip link and phone number from the WhatsApp button. The
            browser can keep map pictures for days. They show the area that you looked at. If you let the browser save
            your email address and password, anyone who uses this phone can sign in as you. A copy of your data that you
            downloaded stays too. Messages that you sent and calls that you made stay on this phone too, and a link that
            you copied can stay, even after you copy something else. SheRoute cannot delete any of these.
          </p>
        </Part>
        <Part title="What we cannot promise">
          <p>
            Whoever runs the server can read and copy what is stored there. When something is deleted, SheRoute
            overwrites it in the database file. Traces can stay on the server’s disk for a while, because the database
            makes a temporary copy during each change and removes it without overwriting it. A backup made earlier still
            holds the data until that backup is deleted.
          </p>
        </Part>
      </div>
    </section>
  );
}

function Fact({ name, children }: { name: string; children: ReactNode }) {
  return (
    <div>
      <dt className="text-sm font-semibold">{name}</dt>
      <dd>{children}</dd>
    </div>
  );
}

function Part({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="max-w-prose wrap-anywhere">
      <h3 className="text-xl">{title}</h3>
      <div className="mt-2">{children}</div>
    </div>
  );
}

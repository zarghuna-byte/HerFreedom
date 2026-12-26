import { Section } from "./Section";

const PRIVATE = [
  {
    title: "Your location",
    text: "SheRoute asks for it only after you press a button, and you can say no. You can search, or pick a point on the map. Your browser finds your position, and may ask a service of its maker for it, for example Google or Apple.",
  },
  {
    title: "Who sent a report",
    text: "A report is not linked to your account, even when you are signed in. SheRoute keeps the area, the date and the time of day, not the exact spot or the exact time.",
  },
  {
    title: "What you write in a report",
    text: "Only moderators and whoever runs this server can read it. SheRoute deletes it 30 days after a moderator decides, or after 90 days if nobody does.",
  },
  {
    title: "Reports of harassment",
    text: "These and other sensitive reports appear only when several exist close together, and not before the first of the month after approval.",
  },
  {
    title: "Your account",
    text: "Your routes are not saved unless you turn that on. You can take a copy of your account data, or delete it.",
  },
];

const SEEN = [
  {
    title: "By the map service",
    text: "Map pictures come from OpenStreetMap’s servers. They see your IP address, the area that you are looking at, and that the request comes from SheRoute’s address. A directions link opens openstreetmap.org, so that site also sees your destination. The page of a trip link can have a link to openstreetmap.org too, with your last place.",
  },
  {
    title: "By everyone",
    text: "The type of a public report, its rough area, the month, the time of day and whether a moderator checked it against a second source.",
  },
  {
    title: "By people with your trip link",
    text: "Your destination, your arrival time and whether you are late. If you share your location when you check in, also the last place and its time. The link stops when you end the sharing or the trip, and by itself 12 hours after your arrival time.",
  },
  {
    title: "By WhatsApp, if you use it",
    text: "When you press the WhatsApp button for a trip link, WhatsApp sees the link, your IP address and, if your contact has one, the phone number, also when you do not send the message.",
  },
  {
    title: "By people who use your phone",
    text: "The browser keeps a history, and can keep map pictures of the area that you looked at. Messages and calls stay on the phone too.",
  },
];

export function Privacy() {
  return (
    <Section title="What stays private, and what does not" className="bg-white">
      {(heading) => (
        <>
          <div className="max-w-2xl">{heading}</div>
          <div className="mt-10 grid gap-10 lg:mt-14 lg:grid-cols-[7fr_5fr] lg:gap-14">
            <div>
              <h3 className="text-2xl">This stays private</h3>
              <Facts facts={PRIVATE} className="mt-6 grid gap-x-10 gap-y-7 sm:grid-cols-2" />
            </div>
            <div className="-mx-4 bg-blush px-4 py-8 sm:mx-0 sm:rounded-card sm:px-8">
              <h3 className="text-2xl">Others can see this</h3>
              <Facts facts={SEEN} className="mt-6 space-y-6" />
            </div>
          </div>
        </>
      )}
    </Section>
  );
}

function Facts({ facts, className }: { facts: typeof PRIVATE; className: string }) {
  return (
    <dl className={className}>
      {facts.map(({ title, text }) => (
        <div key={title}>
          <dt className="font-heading text-lg font-semibold">{title}</dt>
          <dd className="mt-1.5 max-w-prose leading-relaxed">{text}</dd>
        </div>
      ))}
    </dl>
  );
}

import { Section } from "./Section";

const PRIVATE = [
  {
    title: "Your location",
    text: "SheRoute asks for it only after you press a button, and you can say no. You can search, or pick a point on the map.",
  },
  {
    title: "Who sent a report",
    text: "A report is not linked to your account, even when you are signed in. SheRoute keeps the area, the date and the time of day, not the exact spot or the exact time.",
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
    text: "Map pictures come from OpenStreetMap’s servers. They see your IP address and the area you are looking at.",
  },
  {
    title: "By everyone",
    text: "The type of an approved report, its rough area, the month and the time of day. Only moderators read what you write.",
  },
  {
    title: "By people with your trip link",
    text: "Your destination, your arrival time and, if you allow it, the last place where you checked in. The link stops when you end the sharing or the trip.",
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

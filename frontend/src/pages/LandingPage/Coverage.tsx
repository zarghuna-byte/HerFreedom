import { Badge, type BadgeTone } from "../../components/common/Badge";

const FACTS: { subject: string; state: string; tone: BadgeTone; text: string }[] = [
  {
    subject: "Roads and places",
    state: "Mapped, with gaps",
    tone: "amber",
    text: "Leeds roads and mapped public facilities come from OpenStreetMap. This includes mapped hospitals, clinics, police stations, pharmacies and transport stops; records can be incomplete or outdated.",
  },
  {
    subject: "Street lighting",
    state: "Mostly not mapped",
    tone: "amber",
    text: "For most streets, SheRoute cannot tell you if they are lit.",
  },
  {
    subject: "Community reports",
    state: "Only after approval",
    tone: "neutral",
    text: "A moderator reviews submissions before public display. The feed may be empty; no reports do not mean a place has lower risk.",
  },
  {
    subject: "STATS19 road collisions",
    state: "Separate evidence",
    tone: "neutral",
    text: "STATS19 is police-recorded injury collision data for Great Britain. It does not measure harassment or personal safety and is never used as a harassment map layer. SafeRoute counts these past collisions along a route.",
  },
  {
    subject: "Alerts",
    state: "Only if you turn one on",
    tone: "neutral",
    text: "Reminders work only while SheRoute is open. If a trip is overdue, one email can go to a contact that you chose, but only where email is set up. SheRoute is not an emergency service.",
  },
];

export function Coverage() {
  return (
    <div className="mt-16 rounded-card border-2 border-plum bg-white px-5 py-8 sm:px-8 lg:mt-24 lg:px-12 lg:py-12">
      <div className="grid gap-x-10 gap-y-3 lg:grid-cols-2 lg:items-end">
        <h3 className="text-2xl sm:text-3xl">What SheRoute covers today</h3>
        <p className="max-w-prose text-lg">The interactive route and local-support snapshot currently covers Leeds. Survey findings cover wider UK regions, but they are not incident locations.</p>
      </div>
      <dl className="mt-8 divide-y divide-rose border-t border-rose">
        {FACTS.map(({ subject, state, tone, text }) => (
          <div key={subject} className="flex flex-wrap gap-x-8 gap-y-2 py-5">
            <dt className="w-60 max-w-full">
              <span className="block font-heading text-xl font-semibold">{subject}</span>{" "}
              <span className="mt-2 inline-block">
                <Badge tone={tone}>{state}</Badge>
              </span>
            </dt>
            <dd className="max-w-prose flex-1 basis-80 leading-relaxed">{text}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

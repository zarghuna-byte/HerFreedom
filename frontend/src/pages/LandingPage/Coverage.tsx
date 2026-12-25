import { Badge, type BadgeTone } from "../../components/common/Badge";

const FACTS: { subject: string; state: string; tone: BadgeTone; text: string }[] = [
  {
    subject: "Roads and places",
    state: "Mapped, with gaps",
    tone: "amber",
    text: "Roads, hospitals, clinics, police stations, pharmacies and bus stops come from OpenStreetMap, a map made by volunteers. Some are missing or wrong.",
  },
  {
    subject: "Street lighting",
    state: "Almost never mapped",
    tone: "amber",
    text: "For nearly every street, SheRoute cannot tell you if it is lit.",
  },
  {
    subject: "Community reports",
    state: "Only after approval",
    tone: "neutral",
    text: "A moderator reads each one first. There may be none yet, and no reports does not mean lower risk.",
  },
  {
    subject: "Official incident records",
    state: "None",
    tone: "neutral",
    text: "SheRoute has no police or government records of incidents in Peshawar.",
  },
  {
    subject: "Alerts",
    state: "Simulated",
    tone: "neutral",
    text: "Reminders work only while SheRoute is open. If you turn on the alert, it is a demo: no message is sent and nobody is contacted.",
  },
];

export function Coverage() {
  return (
    <div className="mt-16 rounded-card border-2 border-plum bg-white px-5 py-8 sm:px-8 lg:mt-24 lg:px-12 lg:py-12">
      <div className="grid gap-x-10 gap-y-3 lg:grid-cols-2 lg:items-end">
        <h3 className="text-2xl sm:text-3xl">What SheRoute covers today</h3>
        <p className="max-w-prose text-lg">Peshawar only, and not all of it. This is what is there and what is not.</p>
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

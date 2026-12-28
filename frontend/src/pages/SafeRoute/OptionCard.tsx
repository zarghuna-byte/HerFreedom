import type { ReactNode } from "react";

import { Badge } from "../../components/common/Badge";
import { Button } from "../../components/common/Button";
import { Card } from "../../components/common/Card";
import { EvidenceDetails } from "../../components/common/EvidenceBadge";
import { Icon } from "../../components/common/Icon";
import { WhyDialog } from "../../components/common/WhyDialog";
import { FACILITY_TYPES, FacilitySign } from "../../components/maps/facility-types";
import { RouteSample } from "../../components/maps/route-lines";
import { distance } from "../../services/area";
import { KeyFacts } from "./Ranking";
import { duration, lightingOf, type Option, PREFERENCES, type Question, type Ranked, streetName, walkwayOf } from "./trip";

type OptionCardProps = {
  option: Option;
  question: Question;
  /** Its place in the order, when she gave weights. */
  ranked: Ranked | undefined;
  /** How many other routes there are. */
  others: number;
  /** The limits that belong to this route. Those that all routes share are written above the cards. */
  limitations: string[];
  selected: boolean;
  /** The number of the street that is marked on the map, when it is one of this route. */
  street: number | null;
  onShow: () => void;
  onStreet: (index: number) => void;
};

/**
 * One route. Every card looks the same apart from its letter and its line, so that nothing but her own choice
 * speaks for one of them. No green and no red: a colour must not say that a route is safe or not.
 */
export function OptionCard({
  option,
  question,
  ranked,
  others,
  limitations,
  selected,
  street,
  onShow,
  onStreet,
}: OptionCardProps) {
  const { id, indicators, segments, facilities } = option;
  const length = distance(option.distance_m);
  const time = `about ${duration(option.duration_s)} ${question.mode === "walk" ? "on foot" : "by car"}`;
  const [match, reason] = matchOf(option, question);
  const matches = option.matched_preferences.length > 0;
  const headingId = `option-${id}`;

  return (
    <Card
      as="article"
      aria-labelledby={headingId}
      className={selected ? "border-plum! outline-2 outline-plum" : "border-rose!"}
    >
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <h3 id={headingId} className="text-xl">
          Option {id}
        </h3>
        <RouteSample id={id} />
      </div>
      <p className="mt-2">
        <Badge tone="neutral">
          {ranked ? (ranked.rank === 1 ? "First for your choices" : `Number ${ranked.rank} for your choices`) : match}
        </Badge>
      </p>
      {matches && !ranked && <p className="mt-1 text-sm">This match says nothing about safety.</p>}
      <p className="mt-3 flex flex-wrap items-baseline gap-x-3">
        <strong className="font-heading text-2xl">{length}</strong>
        <span>{time}</span>
      </p>
      {ranked && <p className="mt-2 font-semibold">{ranked.reason}</p>}
      <KeyFacts option={option} ranked={ranked} />

      <Fold title="All the evidence for this route">
      {others > 0 && (
        <Part title="How it differs">
          {option.why.length ? <Lines lines={option.why} /> : <p>{noDifference(question, others)}</p>}
        </Part>
      )}
      <Part title="What the data shows">
        <dl className="space-y-2">
          {indicators.map(({ key, label, available, plain }) => (
            <div key={key}>
              <dt className="inline font-semibold">{label}: </dt>
              {!available && <dd className="inline font-semibold">Not available. </dd>}
              <dd className="inline">{plain}</dd>
            </div>
          ))}
        </dl>
      </Part>
      {limitations.length > 0 && (
        <Part title="What to know about this route">
          <Lines lines={limitations} />
        </Part>
      )}
      {option.collisions && (option.collisions.groups.length > 0 || option.collisions.unusual > 0) && (
        <Part title="From the road-collision study">
          <Lines
            lines={[
              ...(option.collisions.groups.length
                ? [
                    `The records near this route belong to ${option.collisions.groups.length === 1 ? "K-Means group" : "K-Means groups"} ${option.collisions.groups.join(", ")} of the Leeds study. A group is a large part of the city, not a danger spot.`,
                  ]
                : []),
              ...(option.collisions.unusual
                ? [
                    `${option.collisions.unusual} of them ${option.collisions.unusual === 1 ? "has" : "have"} a rare combination of details (Isolation Forest). Rare does not mean dangerous.`,
                  ]
                : []),
              "Neither changes the order of the routes. The Random Forest of the study is not used here, because it cannot reliably tell how severe a collision was.",
            ]}
          />
        </Part>
      )}
      </Fold>

      <div className="mt-4 flex flex-wrap items-center gap-x-6 gap-y-1">
        <Button variant="secondary" aria-pressed={selected} className="aria-pressed:border-plum!" onClick={onShow}>
          <Icon name="map" />
          <span>
            Show <span className="sr-only">option {id}</span> on the map
          </span>
        </Button>
        <WhyDialog
          title={`Option ${id}`}
          what={
            <>
              A way from your start to your destination: {length}, {time}. The streets and the places come from
              OpenStreetMap.
            </>
          }
          why={
            ranked ? (
              <>
                Number {ranked.rank} for what matters to you. {ranked.reason} The order says nothing about safety. “How
                this order was made”, under the routes, has every number.
              </>
            ) : (
              reason
            )
          }
          reliability={<Reliability indicators={indicators} />}
        />
      </div>

      <Fold title={`Directions (${option.directions.length})`}>
        <ol className="mt-1 list-decimal space-y-2 pl-6">
          {option.directions.map(({ text, distance_m }, index) => (
            <li key={index}>
              <span dir="auto">{text}</span>, <span className="whitespace-nowrap">{distance(distance_m)}</span>
            </li>
          ))}
        </ol>
        <p className="mt-2 text-sm">
          Worked out from the map. A turn can be missing or not allowed, so please look at the signs on the street.
        </p>
      </Fold>

      <Fold title={`Streets on this route (${segments.length})`}>
        <p className="text-sm">
          In order, from start to destination. Choose one to mark it on the map. Not mapped means that nobody has added
          it to the map yet.
        </p>
        {/* Radio buttons: the whole list is one stop for the Tab key, and the arrow keys go through it. */}
        <div
          role="radiogroup"
          aria-label={`Streets of option ${id}, from start to destination`}
          className="mt-2 max-h-96 space-y-1 overflow-y-auto rounded-control border border-rose p-1"
        >
          {segments.map((segment, index) => (
            <label
              key={index}
              className="flex cursor-pointer flex-wrap items-start gap-x-3 rounded-badge p-2 hover:bg-pearl has-checked:bg-blush"
            >
              <input
                type="radio"
                name={`streets-${id}`}
                checked={index === street}
                onChange={() => onStreet(index)}
                className="mt-0.5 size-5 shrink-0 cursor-pointer accent-berry-strong"
              />
              <span className={BESIDE}>
                <span dir="auto" className="font-semibold">
                  {streetName(segment)}
                </span>
                , {distance(segment.length_m)}
                <span className="block text-sm">Walkway: {walkwayOf(segment)}</span>
                <span className="block text-sm">Street lighting: {lightingOf(segment)}</span>
              </span>
            </label>
          ))}
        </div>
        {street !== null && (
          <Button variant="secondary" className="mt-2 lg:hidden" onClick={onShow}>
            See this street on the map
          </Button>
        )}
      </Fold>

      {facilities.length > 0 && (
        <Fold title={`Places on the map near this route (${facilities.length})`}>
          <p className="text-sm">
            A listed place is not a confirmed refuge. The distance is from the route, in a straight line.
          </p>
          <ul className="mt-2 space-y-2">
            {facilities.map(({ id, type, label, distance_m }) => (
              <li key={id} className="flex flex-wrap items-center gap-x-3">
                <FacilitySign type={type} />
                <span className={BESIDE}>
                  <span dir="auto" className="font-semibold">
                    {label}
                  </span>
                  <span className="block text-sm">
                    {FACILITY_TYPES[type].label}
                    {distance_m !== null && `, ${distance(distance_m)} from the route`}
                  </span>
                </span>
              </li>
            ))}
          </ul>
        </Fold>
      )}
    </Card>
  );
}

/** Text next to a sign. With very large text on a small screen it goes under the sign, so that words stay whole. */
const BESIDE = "min-w-0 flex-1 basis-28 wrap-anywhere";

/** What the card says about her choice, and the longer answer to "Why am I seeing this?". */
function matchOf({ matched_preferences: matched }: Option, { preference, mode }: Question): [string, ReactNode] {
  const { label, looksFor } = PREFERENCES[preference];
  if (matched.includes(preference)) {
    return [
      `Matches what you asked for: ${label}`,
      `You asked for “${label}”. The search looks for ${looksFor[mode]}. This is the route that it found. The numbers on the card say what this route has. That can be little or nothing. This match says nothing about safety.`,
    ];
  }
  const others = matched.map((other) => PREFERENCES[other].label);
  if (others.length) {
    return [
      `Matches ${others.length === 1 ? "another choice" : "other choices"}: ${others.join(" and ")}`,
      `You asked for “${label}”. This route is what you get for “${others.join("” and “")}”. It is here so that you can compare. It says nothing about safety.`,
    ];
  }
  return [
    "Another way to compare with",
    "This route matches none of your choices. It is here so that you can compare more than one way. It can be longer than another route here, or have less on the map. It says nothing about safety.",
  ];
}

const noDifference = ({ mode }: Question, others: number) =>
  `We found no clear difference in length${mode === "walk" ? ", mapped walkways" : ""} or mapped places between this ` +
  `route and the other${others === 1 ? " one" : "s"}. That does not mean that the routes are the same.`;

/** Why each line is there and how it is counted, then where the map data comes from. */
function Reliability({ indicators }: Pick<Option, "indicators">) {
  const coverage = indicators.find(({ key }) => key === "coverage");
  return (
    <div className="space-y-3">
      {indicators.map(({ key, label, why }) => (
        <p key={key}>
          <strong>{label}:</strong> {why}
        </p>
      ))}
      {coverage && <EvidenceDetails evidence={coverage.evidence} />}
    </div>
  );
}

function Part({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="mt-4">
      <h4 className="mb-1 font-semibold">{title}</h4>
      {children}
    </div>
  );
}

export function Lines({ lines }: { lines: string[] }) {
  return (
    <ul className="list-disc space-y-1 pl-5">
      {lines.map((line) => (
        <li key={line}>{line}</li>
      ))}
    </ul>
  );
}

function Fold({ title, children }: { title: string; children: ReactNode }) {
  return (
    <details className="group mt-2">
      <summary className="-ml-1 flex min-h-11 w-fit cursor-pointer list-none items-center gap-1 rounded-control px-1 font-semibold underline decoration-berry decoration-2 underline-offset-4 [&::-webkit-details-marker]:hidden">
        {title}
        <Icon name="chevron" className="size-4! group-open:rotate-180" />
      </summary>
      {children}
    </details>
  );
}

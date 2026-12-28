import type { components } from "../../services/api-types";
import type { LegendItem } from "./Legend";
import { SIGN } from "./sign";

/**
 * How each layer looks, for the map, the legend and the list. Every layer has its own shape or pattern, so colour is
 * never the only difference. Nothing here needs Leaflet.
 */

export type StreetTopic = "walkway" | "lit";
export type StreetStatus = components["schemas"]["LayerProperties"]["lit"];

/** "Not mapped" is a thing of its own. It must never read as "no". */
export const STREET_WORDS: Record<StreetTopic, Record<StreetStatus, string>> = {
  walkway: {
    yes: "Mapped with a walkway",
    no: "Mapped without a walkway",
    unknown: "Not mapped, so it may have a walkway or not",
  },
  lit: {
    yes: "Mapped as lit",
    no: "Mapped as not lit",
    unknown: "Not mapped, so it may be lit or not",
  },
};

type Stroke = { className: string; weight: number; dashArray?: string; lineCap?: "butt" | "round" };

/**
 * The strokes of a street, the lowest first. White lies under each, for the contrast on every map picture. Lighting is
 * wider than a walkway, so both can be seen on the same street. The dashes are short, because many streets are too.
 */
export const STREET_STROKES: Record<StreetTopic, Record<Exclude<StreetStatus, "unknown">, Stroke[]>> = {
  walkway: {
    yes: [
      { className: "stroke-white", weight: 7 },
      { className: "stroke-mint", weight: 4 },
    ],
    no: [
      { className: "stroke-white", weight: 7 },
      { className: "stroke-mint", weight: 4, dashArray: "0.1 8", lineCap: "round" },
    ],
  },
  lit: {
    yes: [
      { className: "stroke-amber", weight: 16 },
      { className: "stroke-white", weight: 10 },
    ],
    no: [
      { className: "stroke-white", weight: 16, lineCap: "butt" },
      { className: "stroke-amber", weight: 16, dashArray: "3 6", lineCap: "butt" },
    ],
  },
};

export const SQUARE_CLASS = "fill-berry stroke-plum";
export const GROUP_CLASS = "stroke-plum";

export function StreetSign({ topic, status }: { topic: StreetTopic; status: StreetStatus }) {
  return (
    <svg viewBox="0 0 40 20" aria-hidden="true" className="h-5 w-10 shrink-0" fill="none">
      {status === "unknown" ? (
        // Nothing is drawn on such a street, so the sign is an empty frame.
        <rect x="1" y="3" width="38" height="14" rx="3" className="fill-white stroke-berry" strokeDasharray="2 3" />
      ) : (
        STREET_STROKES[topic][status].map(({ className, weight, dashArray, lineCap }) => (
          <path
            key={weight + className}
            d="M4 10H36"
            className={className}
            strokeWidth={weight}
            strokeDasharray={dashArray}
            strokeLinecap={lineCap}
          />
        ))
      )}
    </svg>
  );
}

export const streetLegend = (topic: StreetTopic): LegendItem[] =>
  (["yes", "no", "unknown"] as const).map((status) => ({
    sign: <StreetSign topic={topic} status={status} />,
    label: STREET_WORDS[topic][status],
  }));

export const SQUARE_LEGEND: LegendItem = {
  sign: (
    <svg viewBox="0 0 20 20" aria-hidden="true" className="size-5 shrink-0">
      <rect x="2" y="2" width="16" height="16" className={SQUARE_CLASS} fillOpacity="0.45" strokeWidth="2" />
    </svg>
  ),
  label: "Reports in a square of about 250 m",
};

export const GROUP_LEGEND: LegendItem = {
  sign: <span className={`${SIGN} border-dashed border-2 bg-white font-semibold text-plum`}>A</span>,
  label: "Group of reports",
};

export const COLLISION_LEGEND: LegendItem[] = [
  {
    sign: (
      <span className="mx-1 flex size-5 rotate-45 items-center justify-center rounded-[4px] bg-plum text-[11px] font-semibold text-white">
        <span className="-rotate-45">9</span>
      </span>
    ),
    label: "Several past collisions",
  },
  ...(
    [
      ["Fatal", 8, "fill-plum"],
      ["Serious", 6.5, "fill-rose"],
      ["Slight", 5, "fill-white"],
    ] as const
  ).map(([label, radius, fill]) => ({
    sign: (
      <svg viewBox="0 0 20 20" aria-hidden="true" className="size-5 shrink-0">
        <circle cx="10" cy="10" r={radius} className={`${fill} stroke-plum`} strokeWidth="2.5" />
      </svg>
    ),
    label: `${label} collision`,
  })),
];

export const AREA_LEGEND: LegendItem = {
  sign: (
    <svg viewBox="0 0 20 20" aria-hidden="true" className="size-5 shrink-0" fill="none">
      <circle cx="10" cy="10" r="8" className="stroke-berry-strong" strokeWidth="2" />
    </svg>
  ),
  label: "1 km around the place that you chose",
};

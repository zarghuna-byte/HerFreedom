import { Icon } from "../../components/common/Icon";
import { isRough } from "../../components/maps/LocationMessage";
import { SIGN } from "../../components/maps/sign";
import { useEarlierTime } from "../../hooks/useEarlierTime";
import type { components } from "../../services/api-types";
import { distance, type Point } from "../../services/area";

type Schemas = components["schemas"];
export type Question = Schemas["RouteCompareRequest"];
export type Answer = Schemas["RouteCompareResponse"];
export type Option = Schemas["RouteOption"];
export type Segment = Schemas["RouteSegment"];
export type Mode = Question["mode"];
export type Preference = Question["preference"];

export type End = "origin" | "destination";

export const END_LABELS: Record<End, string> = { origin: "Start", destination: "Destination" };
export const ENDS: End[] = ["origin", "destination"];

/** One end of the trip, as she chose it. */
export type Stop = {
  /** What the search field shows. */
  text: string;
  /** Null until a place is chosen, and again when she edits the text after that. */
  point: Point | null;
  /** Only for a place from the search. */
  name: string | null;
  /** Only for a position that her device found: by how many metres it can be wrong. */
  accuracy?: number | null;
  /** Only for such a position: when it was found. */
  foundAt?: number | null;
};

/** What follows the name of a position. A rough one must not look like an exact one. */
export const knownTo = (accuracy: number | null = null) =>
  isRough(accuracy) ? `, known to about ${distance(accuracy!)}` : "";

/** An old position of hers gets another name, with its time. */
export function useNameWithTime(stop: Stop): Stop {
  const earlier = useEarlierTime(stop.foundAt ?? null);
  return earlier ? { ...stop, text: `Your earlier position from ${earlier}${knownTo(stop.accuracy)}` } : stop;
}

/** The shape and the colours of an end, on the map and next to it: a ring at the start, a pin at the destination. */
export const END_SIGNS = {
  origin: { className: "bg-white text-plum", sign: <span className="size-4 rounded-full border-4 border-current" /> },
  destination: { className: "bg-plum text-white", sign: <Icon name="pin" /> },
};

export function EndSign({ end }: { end: End }) {
  const { className, sign } = END_SIGNS[end];
  return <span className={`${SIGN} ${className}`}>{sign}</span>;
}

const HELPFUL_PLACES = "hospitals, clinics, police stations and transport stops";
// The reason is the same sentence as `NO_EXPOSURE_DATA` in the backend, and a test compares them.
const NO_EXPOSURE_DATA =
  "Historical collision records are unavailable for this area, so this route preference cannot be compared.";

type PreferenceText = {
  /** The word that the API uses in its sentences. */
  label: string;
  /** Next to the choice in the form. */
  hint: Record<Mode, string>;
  /** Follows "The search looks for", under "Why am I seeing this?". The route that it finds can have none of it. */
  looksFor: Record<Mode, string>;
};

export const PREFERENCES: Record<Preference, PreferenceText> = {
  balanced: {
    label: "Balanced",
    hint: {
      walk: "Between the two choices below: a short way that also looks for mapped walkways.",
      drive: `Between the two choices below: a short way that also looks for ${HELPFUL_PLACES}.`,
    },
    looksFor: {
      walk: `a short way, and accepts some detour for mapped walkways and for nearby ${HELPFUL_PLACES}`,
      drive: `a short way, and accepts some detour for nearby ${HELPFUL_PLACES}`,
    },
  },
  shortest: {
    label: "Shortest",
    hint: { walk: "The shortest way on the map.", drive: "The shortest way on the map." },
    looksFor: { walk: "the shortest way on the map", drive: "the shortest way on the map" },
  },
  infrastructure: {
    label: "Infrastructure",
    hint: {
      walk: `Looks for more mapped walkways, and more ${HELPFUL_PLACES} close by. It can be longer.`,
      drive: `Looks for more ${HELPFUL_PLACES} close by. It can be longer.`,
    },
    looksFor: {
      walk: `mapped walkways and nearby ${HELPFUL_PLACES}, even when that way is longer`,
      drive: `nearby ${HELPFUL_PLACES}, even when that way is longer`,
    },
  },
  lower_exposure: {
    label: "Lower exposure",
    hint: {
      walk: `Looks for fewer police-recorded road collisions within 50 m of the route in the 2021–2025 Leeds dataset. This is historical road-collision evidence, not a personal safety score. ${NO_EXPOSURE_DATA}`,
      drive: `Looks for fewer police-recorded road collisions within 50 m of the route in the 2021–2025 Leeds dataset. This is historical road-collision evidence, not a personal safety score. ${NO_EXPOSURE_DATA}`,
    },
    looksFor: {
      walk: "fewer police-recorded road collisions within 50 m in the 2021–2025 Leeds dataset, when those records are available",
      drive: "fewer police-recorded road collisions within 50 m in the 2021–2025 Leeds dataset, when those records are available",
    },
  },
};

const WALKWAY: Record<string, string> = { yes: "Mapped", no: "Mapped as having none" };
const LIT: Record<string, string> = { yes: "Mapped as lit", no: "Mapped as unlit" };

/** What the map says about a street. A value that this version does not know counts as not mapped. */
export const walkwayOf = ({ walkway }: Segment) => WALKWAY[walkway] ?? "Not mapped";
export const lightingOf = ({ lit }: Segment) => LIT[lit] ?? "Not mapped";

const KINDS: Record<string, string> = {
  motorway: "Main road",
  trunk: "Main road",
  primary: "Main road",
  secondary: "Main road",
  residential: "Residential street",
  living_street: "Residential street",
  service: "Service road",
  footway: "Footpath",
  path: "Path",
  pedestrian: "Street for people on foot",
  steps: "Steps",
  track: "Track",
};

/** Most streets in Leeds have no name on the map. The kind of street then helps to recognise it. */
export function streetName({ name, highway }: Segment): string {
  return name ?? `${KINDS[highway.replace(/_link$/, "")] ?? "Street"} without a name on the map`;
}

/** "1 h 34 min". The API says next to it what the time leaves out. */
export function duration(seconds: number): string {
  const minutes = Math.max(1, Math.round(seconds / 60));
  const hours = Math.floor(minutes / 60);
  return hours ? `${hours} h${minutes % 60 ? ` ${minutes % 60} min` : ""}` : `${minutes} min`;
}

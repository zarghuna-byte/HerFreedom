import type { MapFacility } from "../../components/maps/FacilityMarkers";
import { FACILITY_TYPES } from "../../components/maps/facility-types";
import type { Street } from "../../components/maps/InfrastructureLayer";
import { STREET_WORDS, StreetSign, type StreetTopic } from "../../components/maps/layer-signs";
import { groupInWords, type Hotspot, PATTERN_NOTE, type Square, squareInWords } from "../../components/maps/map-words";
import { distance } from "../../services/area";
import { CATEGORIES, keysOf, monthInWords, TIME_BANDS, VERIFICATION } from "../../services/reports";

/** One thing on the map in words. The list and the line under the map use the same words. */

export type Selected =
  | { kind: "square"; square: Square }
  | { kind: "group"; group: Hotspot; index: number }
  | { kind: "facility"; facility: MapFacility }
  | { kind: "street"; street: Street };

export function SquareDetails({ square, facilities }: { square: Square; facilities: MapFacility[] }) {
  return (
    <>
      <p className="font-semibold">{squareInWords(square, facilities)}</p>
      <ul className="list-disc pl-5">
        {square.reports.map(({ id, category, month, time_band, verification }) => (
          <li key={id}>
            {CATEGORIES[category].label}, {monthInWords(month)}, {TIME_BANDS[time_band].label.toLowerCase()}.{" "}
            {VERIFICATION[verification].label}.
          </li>
        ))}
      </ul>
    </>
  );
}

export function GroupDetails({ group, index }: { group: Hotspot; index: number }) {
  const { radius_m, categories, time_bands } = group;
  return (
    <>
      <p className="font-semibold">{groupInWords(group, index)}</p>
      <p>All inside a circle that reaches {distance(radius_m)} from its middle.</p>
      <p>Types: {countsInWords(categories, CATEGORIES)}.</p>
      <p>Times of day: {countsInWords(time_bands, TIME_BANDS)}.</p>
    </>
  );
}

/** "Poor lighting (20), Something else (2)", in the order of the API. */
const countsInWords = <Key extends string>(
  counts: Partial<Record<Key, number>>,
  words: Record<Key, { label: string }>,
): string =>
  keysOf(counts as Record<Key, number>)
    .map((key) => `${words[key].label} (${counts[key]})`)
    .join(", ");

export function StreetDetails({ street }: { street: Street }) {
  return (
    <>
      <p className="font-semibold">A street that is on the map</p>
      <ul className="space-y-1">
        {(["walkway", "lit"] satisfies StreetTopic[]).map((topic) => (
          <li key={topic} className="flex items-center gap-2">
            <StreetSign topic={topic} status={street[topic]} />
            <span>
              {topic === "walkway" ? "Walkway" : "Lighting"}: {STREET_WORDS[topic][street[topic]]}
            </span>
          </li>
        ))}
      </ul>
    </>
  );
}

/** What she chose on the map or in the list. */
export function SelectedDetails({ selected, facilities }: { selected: Selected; facilities: MapFacility[] }) {
  switch (selected.kind) {
    case "square":
      return <SquareDetails square={selected.square} facilities={facilities} />;
    case "group":
      return (
        <>
          <GroupDetails group={selected.group} index={selected.index} />
          <p>{PATTERN_NOTE}</p>
        </>
      );
    case "facility":
      return (
        <>
          <p dir="auto" className="font-semibold">
            {selected.facility.label}
          </p>
          <p>{FACILITY_TYPES[selected.facility.type].label}. A listed place is not a confirmed refuge.</p>
        </>
      );
    case "street":
      return <StreetDetails street={selected.street} />;
  }
}

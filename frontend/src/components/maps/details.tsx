import type { components } from "../../services/api-types";
import { distance } from "../../services/area";
import { CATEGORIES, keysOf, monthInWords, TIME_BANDS, VERIFICATION } from "../../services/reports";
import { PlaceName } from "../common/PlaceName";
import { type Collision, SEVERITY_WORDS } from "./collisions";
import { FACILITY_TYPES } from "./facility-types";
import type { MapFacility } from "./FacilityMarkers";
import type { Street } from "./InfrastructureLayer";
import { STREET_WORDS, StreetSign, type StreetTopic } from "./layer-signs";
import { groupInWords, type Hotspot, PATTERN_NOTE, type Square, squareInWords, whichPlace } from "./map-words";

/** One thing on the map in words. The list and the line under the map use the same words. */

export type PublicPlace = components["schemas"]["MapFacility"];

export type Selected =
  | { kind: "square"; square: Square }
  | { kind: "group"; group: Hotspot; index: number }
  | { kind: "facility"; facility: PublicPlace }
  | { kind: "street"; street: Street }
  | { kind: "collision"; collision: Collision };

/** `words` are those of `squareInWords`. */
export function SquareDetails({ square, words }: { square: Square; words: string }) {
  return (
    <>
      <p className="font-semibold">{words}</p>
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

type GroupDetailsProps = { group: Hotspot; index: number; facilities: MapFacility[] };

export function GroupDetails({ group, index, facilities }: GroupDetailsProps) {
  const { radius_m, categories, time_bands } = group;
  return (
    <>
      <p className="font-semibold">{groupInWords(group, index, facilities)}</p>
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

/** The names of a place as Nearby Help shows them, and where it is when they do not tell which one it is. */
export function PlaceNames({ place, facilities }: { place: PublicPlace; facilities: MapFacility[] }) {
  const { name, name_en, name_ur, label } = place;
  const where = whichPlace(place, facilities);
  return (
    <>
      <p>
        <PlaceName name={name ?? label} nameEn={name_en} />
        {where && `, ${where}`}
      </p>
      {name_ur && name_ur !== name && (
        <p>
          <span dir="auto" lang="ur">
            {name_ur}
          </span>
        </p>
      )}
    </>
  );
}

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
      return <SquareDetails square={selected.square} words={squareInWords(selected.square, facilities)} />;
    case "group":
      return (
        <>
          <GroupDetails group={selected.group} index={selected.index} facilities={facilities} />
          <p>{PATTERN_NOTE}</p>
        </>
      );
    case "facility":
      return (
        <>
          <div className="font-semibold">
            <PlaceNames place={selected.facility} facilities={facilities} />
          </div>
          <p>{FACILITY_TYPES[selected.facility.type].label}. A listed place is not a confirmed refuge.</p>
        </>
      );
    case "street":
      return <StreetDetails street={selected.street} />;
    case "collision":
      return (
        <>
          <p className="font-semibold">
            {SEVERITY_WORDS[selected.collision.severity]} road collision, {selected.collision.year}
          </p>
          <p>
            A past traffic collision with an injury, as the police recorded it. It is not about harassment, and it does
            not say what will happen here.
          </p>
        </>
      );
  }
}

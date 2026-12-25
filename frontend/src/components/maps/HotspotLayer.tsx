import type { Circle as LeafletCircle } from "leaflet";
import { useRef } from "react";
import { Circle, Pane } from "react-leaflet";

import { PESHAWAR, type Point } from "../../services/area";
import type { MapFacility } from "./FacilityMarkers";
import { GROUP_CLASS } from "./layer-signs";
import { groupFacts, groupInWords, groupLetter, type Hotspot, samePoint } from "./map-words";
import { MapPin } from "./MapPin";
import { useShapeName } from "./shape";

type HotspotLayerProps = {
  /** The `clusters` of the API. Their letters are A, B and so on, in this order, also in a list. */
  groups: Hotspot[];
  /** The places of the map. The closest one with a name says where a group is. */
  facilities: MapFacility[];
  /** The centre of the chosen group. */
  selected: Point | null;
  onSelect: (group: Hotspot) => void;
};

/**
 * Groups of reports, for use inside `BaseMap`. Each has its number of reports and its dates on the map. Write
 * `PATTERN_NOTE` next to the map. The circles are empty and not red, because they are no warning about a place.
 */
export function HotspotLayer({ groups, facilities, selected, onSelect }: HotspotLayerProps) {
  const marks = groups.map((group, index) => ({
    group,
    letter: groupLetter(index),
    key: `${group.centre.lat},${group.centre.lon}`,
    label: groupInWords(group, index, facilities),
    selected: !!selected && samePoint(group.centre, selected),
    onPress: () => onSelect(group),
  }));
  return (
    <>
      <Pane name="groups" style={{ zIndex: 620 }}>
        {marks.map(({ key, letter: _, ...mark }) => (
          <Ring key={key} {...mark} />
        ))}
      </Pane>
      {/* Leaflet draws all lines of a pane over its pins. */}
      <Pane name="group-letters" style={{ zIndex: 621 }}>
        {marks.map(({ key, letter, group, ...mark }) => (
          <MapPin
            key={key}
            {...mark}
            // At the top of the circle, so that it hides none of the squares inside.
            point={{ lat: group.centre.lat + group.radius_m / 111_320, lon: group.centre.lon }}
            className="border-2! border-dashed bg-white font-semibold text-plum"
          >
            {letter}
            <span className={`${LABEL} ${group.centre.lon > MIDDLE ? "right-full mr-1" : "left-full ml-1"}`}>
              {groupFacts(group, true)}
            </span>
          </MapPin>
        ))}
      </Pane>
    </>
  );
}

/** The label points to the middle of the city, so that the edge of the map does not cut it off. */
const MIDDLE = (PESHAWAR.west + PESHAWAR.east) / 2;
const LABEL =
  "absolute top-1/2 w-max max-w-29 -translate-y-1/2 rounded-badge border border-plum bg-white px-1.5 py-0.5 text-left text-xs font-semibold text-plum";

type RingProps = { group: Hotspot; label: string; selected: boolean; onPress: () => void };

function Ring({ group: { centre, radius_m }, label, selected, onPress }: RingProps) {
  const shape = useRef<LeafletCircle>(null);
  useShapeName(shape, { label, selected });
  const where = { center: [centre.lat, centre.lon] as [number, number], radius: radius_m, fill: false };
  return (
    <>
      <Circle
        {...where}
        ref={shape}
        // The white line takes the press, because a press between two dashes goes through to the map.
        bubblingMouseEvents={false} // or the map would count the press too, and ask about the area
        className="stroke-white"
        pathOptions={{ weight: selected ? 14 : 10 }}
        eventHandlers={{ click: onPress }}
      />
      <Circle {...where} {...DASHES} interactive={false} className={GROUP_CLASS} pathOptions={{ weight: selected ? 7 : 4 }} />
    </>
  );
}

const DASHES = { dashArray: "10 6", lineCap: "butt" as const };

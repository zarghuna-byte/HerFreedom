import { Circle, CircleMarker, Tooltip } from "react-leaflet";

import { BaseMap } from "../../components/maps/BaseMap";
import type { Bounds } from "../../services/area";
import type { components } from "../../services/api-types";
import type { MlResults } from "./study";

type CollisionExplorer = components["schemas"]["CollisionExplorer"];

const LEEDS: Bounds = { west: -1.8, south: 53.7, east: -1.29, north: 53.98 };

type LeedsMapProps = {
  groups: MlResults["hotspots"]["groups"];
  records?: CollisionExplorer["records"];
  className: string;
};

/** In its own file, so that the page does not wait for Leaflet. */
export default function LeedsMap({ groups, records = [], className }: LeedsMapProps) {
  // Large enough for all circles one step closer. The map is not taller than a part of the screen, see `Leeds`.
  // The width is the one of `lg`, in rem as there: with large text the map has the shape of the one on a phone.
  const isLarge = window.matchMedia?.("(min-width: 64rem) and (min-height: 680px)").matches;
  const center = {
    // From the edges of the circles, or the widest one would be cut off. On a small map they all sit a little lower,
    // because the zoom buttons would cover the one in the north-east.
    lat: middle(groups.flatMap(({ latitude, radius_m }) => edges(latitude, radius_m))) + (isLarge ? 0 : 0.04),
    lon: middle(groups.map(({ longitude }) => longitude)),
  };
  return (
    <BaseMap
      label="Map of the groups of collisions in Leeds"
      bounds={LEEDS}
      center={center}
      zoom={isLarge ? 11 : 10}
      picturesFailedHint="The circles and the list still work."
      className={className}
    >
      {groups.map(({ number, latitude, longitude, radius_m }) => (
        // As wide as half of the group. A pin would look like one exact place.
        <Circle
          key={number}
          center={[latitude, longitude]}
          radius={radius_m}
          interactive={false} // nothing to press, so the map under it still zooms and moves
          bubblingMouseEvents={false}
          pathOptions={{ color: "var(--color-plum)", weight: 2, fillColor: "var(--color-berry)", fillOpacity: 0.2 }}
        >
          <Tooltip
            permanent
            direction="center"
            className="border-0! bg-white/85! px-1! py-0! font-sans! text-xs! font-bold text-plum! shadow-none!"
          >
            {number}
          </Tooltip>
        </Circle>
      ))}
      {records.map((record) => (
        <CircleMarker
          key={record.collision_index}
          center={[record.latitude, record.longitude]}
          radius={record.is_anomaly ? 5 : 3}
          pathOptions={{
            color: record.is_anomaly ? "var(--color-plum)" : "var(--color-berry)",
            fillColor: record.is_anomaly ? "var(--color-plum)" : "var(--color-berry)",
            fillOpacity: 0.7,
            weight: 1,
          }}
        >
          <Tooltip>
            {record.is_anomaly ? "Unusual record" : "Collision record"} · {record.collision_year}
            {record.hotspot_cluster ? ` · Group ${record.hotspot_cluster}` : ""}
          </Tooltip>
        </CircleMarker>
      ))}
    </BaseMap>
  );
}

/** The southern and the northern edge of a circle. One degree of latitude is about 111 km. */
const edges = (latitude: number, radius_m: number) => [latitude - radius_m / 111_000, latitude + radius_m / 111_000];

const middle = (values: number[]) => (Math.min(...values) + Math.max(...values)) / 2;

import type { Map as LeafletMap } from "leaflet";
import { memo, type ReactNode, type Ref, useCallback } from "react";
import { Circle, Pane } from "react-leaflet";

import type { Point } from "../../services/area";
import { AREA_RADIUS_M } from "./AreaSummary";
import { BaseMap } from "./BaseMap";
import type { PublicPlace, Selected } from "./details";
import { ClusteredFacilities } from "./ClusteredFacilities";
import { CollisionLayer } from "./CollisionLayer";
import type { Collision } from "./collisions";
import { HotspotLayer } from "./HotspotLayer";
import { InfrastructureLayer, type StreetFeature } from "./InfrastructureLayer";
import type { Hotspot, Square } from "./map-words";
import { MapPin } from "./MapPin";
import { ReportLayer } from "./ReportLayer";

type CityMapProps = {
  /** What the map shows, for screen readers. */
  label: string;
  /** What still works without the pictures. */
  picturesFailedHint: string;
  /** What is drawn. A layer that is turned off or did not load is empty. */
  squares: Square[];
  groups: Hotspot[];
  facilities: PublicPlace[];
  walkways: StreetFeature[];
  lighting: StreetFeature[];
  collisions?: Collision[];
  /** All places, also those that are not drawn. They say where a square or a group is. */
  landmarks: PublicPlace[];
  selected: Selected | null;
  /** The place with the summary, and the name of its pin. */
  place: { point: Point; label: string } | null;
  /** Where the map moves to. */
  center: Point | undefined;
  onSelect: (selected: Selected) => void;
  onPick: (point: Point) => void;
  /** What she chose, in words. It stands directly under the map. */
  answer: ReactNode;
  /** For the page where the map takes all the room. See `BaseMap`. */
  fill?: boolean;
  overlay?: ReactNode;
  controls?: ReactNode;
  className: string;
  ref: Ref<LeafletMap>;
};

/** The white line below keeps the other one visible on dark parts of the map pictures. */
const AREA_LINES = [
  { weight: 5, className: "fill-none stroke-white" },
  { weight: 2, className: "fill-none stroke-berry-strong" },
];

/** There are thousands, and a press on one thing does not change the others. */
const PlaceMarkers = memo(ClusteredFacilities<PublicPlace>);
const Collisions = memo(CollisionLayer);
const NO_COLLISIONS: Collision[] = [];

/** The map of the Safety Map and of the Command Center. In its own file, so that nothing else waits for Leaflet. */
export default function CityMap({
  label,
  picturesFailedHint,
  squares,
  groups,
  facilities,
  walkways,
  lighting,
  collisions = NO_COLLISIONS,
  landmarks,
  selected,
  place,
  center,
  onSelect,
  onPick,
  answer,
  fill,
  overlay,
  controls,
  className,
  ref,
}: CityMapProps) {
  const onPlace = useCallback((facility: PublicPlace) => onSelect({ kind: "facility", facility }), [onSelect]);
  const onCollision = useCallback((collision: Collision) => onSelect({ kind: "collision", collision }), [onSelect]);
  const onSquare = useCallback((square: Square) => onSelect({ kind: "square", square }), [onSelect]);
  return (
    <BaseMap
      ref={ref}
      label={label}
      center={center}
      onPick={onPick}
      answer={answer}
      fill={fill}
      overlay={overlay}
      controls={controls}
      picturesFailedHint={picturesFailedHint}
      className={className}
    >
      <InfrastructureLayer
        topic="lit"
        features={lighting}
        onPress={(street) => onSelect({ kind: "street", street })}
      />
      <InfrastructureLayer
        topic="walkway"
        features={walkways}
        onPress={(street) => onSelect({ kind: "street", street })}
      />
      {collisions.length > 0 && (
        <Collisions
          collisions={collisions}
          selectedId={selected?.kind === "collision" ? selected.collision.id : null}
          onSelect={onCollision}
        />
      )}
      <PlaceMarkers
        facilities={facilities}
        selectedId={selected?.kind === "facility" ? selected.facility.id : null}
        onSelect={onPlace}
      />
      <ReportLayer
        squares={squares}
        facilities={landmarks}
        selected={selected?.kind === "square" ? selected.square.cell : null}
        onSelect={onSquare}
      />
      <HotspotLayer
        groups={groups}
        facilities={landmarks}
        selected={selected?.kind === "group" ? selected.group.centre : null}
        onSelect={(group) => onSelect({ kind: "group", group, index: groups.indexOf(group) })}
      />
      <Pane name="chosen" style={{ zIndex: 630 }}>
        {selected?.kind === "street" && (
          <MapPin
            point={selected.street.point}
            label="The street that you chose"
            className="bg-white text-plum ring-4 ring-plum"
          />
        )}
        {place && (
          <>
            <MapPin point={place.point} label={place.label} />
            {/* A press inside this circle is a press on the map: she looks at another place. */}
            {AREA_LINES.map((line) => (
              <Circle
                key={`${line.weight},${place.point.lat},${place.point.lon}`}
                center={[place.point.lat, place.point.lon]}
                radius={AREA_RADIUS_M}
                interactive={false}
                {...line}
              />
            ))}
          </>
        )}
      </Pane>
    </BaseMap>
  );
}

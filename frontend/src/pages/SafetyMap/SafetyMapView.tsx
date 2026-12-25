import type { Map as LeafletMap } from "leaflet";
import { memo, type ReactNode, type Ref, useCallback } from "react";
import { Circle, Pane } from "react-leaflet";

import { AREA_RADIUS_M } from "../../components/maps/AreaSummary";
import { BaseMap } from "../../components/maps/BaseMap";
import { FacilityMarkers } from "../../components/maps/FacilityMarkers";
import { HotspotLayer } from "../../components/maps/HotspotLayer";
import { InfrastructureLayer, type StreetFeature } from "../../components/maps/InfrastructureLayer";
import type { Hotspot, Square } from "../../components/maps/map-words";
import { MapPin } from "../../components/maps/MapPin";
import { ReportLayer } from "../../components/maps/ReportLayer";
import type { Point } from "../../services/area";
import type { PublicPlace, Selected } from "./details";

type SafetyMapViewProps = {
  /** What is drawn. A layer that is turned off or did not load is empty. */
  squares: Square[];
  groups: Hotspot[];
  facilities: PublicPlace[];
  walkways: StreetFeature[];
  lighting: StreetFeature[];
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
  className: string;
  ref: Ref<LeafletMap>;
};

/** The white line below keeps the other one visible on dark parts of the map pictures. */
const AREA_LINES = [
  { weight: 5, className: "fill-none stroke-white" },
  { weight: 2, className: "fill-none stroke-berry-strong" },
];

/** There are up to 232, and a press on one thing does not change the others. */
const PlaceMarkers = memo(FacilityMarkers<PublicPlace>);

/** In its own file, so that the lists do not wait for Leaflet. */
export default function SafetyMapView({
  squares,
  groups,
  facilities,
  walkways,
  lighting,
  landmarks,
  selected,
  place,
  center,
  onSelect,
  onPick,
  answer,
  className,
  ref,
}: SafetyMapViewProps) {
  const onPlace = useCallback((facility: PublicPlace) => onSelect({ kind: "facility", facility }), [onSelect]);
  const onSquare = useCallback((square: Square) => onSelect({ kind: "square", square }), [onSelect]);
  return (
    <BaseMap
      ref={ref}
      label="Safety map of Peshawar"
      center={center}
      onPick={onPick}
      answer={answer}
      picturesFailedHint="The marks on the map and the lists still work."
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

import type { Map as LeafletMap } from "leaflet";
import type { Ref } from "react";
import { Circle, Pane } from "react-leaflet";

import { AREA_RADIUS_M } from "../../components/maps/AreaSummary";
import { BaseMap } from "../../components/maps/BaseMap";
import { FacilityMarkers, type MapFacility } from "../../components/maps/FacilityMarkers";
import { HotspotLayer } from "../../components/maps/HotspotLayer";
import { InfrastructureLayer, type StreetFeature } from "../../components/maps/InfrastructureLayer";
import type { Hotspot, Square } from "../../components/maps/map-words";
import { MapPin } from "../../components/maps/MapPin";
import { ReportLayer } from "../../components/maps/ReportLayer";
import type { Point } from "../../services/area";
import type { Selected } from "./details";

type SafetyMapViewProps = {
  /** What is drawn. A layer that is turned off or did not load is empty. */
  squares: Square[];
  groups: Hotspot[];
  facilities: MapFacility[];
  walkways: StreetFeature[];
  lighting: StreetFeature[];
  /** All places, also those that are not drawn. They say where a square is. */
  landmarks: MapFacility[];
  selected: Selected | null;
  /** The place with the summary, and the name of its pin. */
  place: { point: Point; label: string } | null;
  /** Where the map moves to. */
  center: Point | undefined;
  onSelect: (selected: Selected) => void;
  onPick: (point: Point) => void;
  className: string;
  ref: Ref<LeafletMap>;
};

/** The white line below keeps the other one visible on dark parts of the map pictures. */
const AREA_LINES = [
  { weight: 5, className: "fill-none stroke-white" },
  { weight: 2, className: "fill-none stroke-berry-strong" },
];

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
  className,
  ref,
}: SafetyMapViewProps) {
  return (
    <BaseMap
      ref={ref}
      label="Safety map of Peshawar"
      center={center}
      onPick={onPick}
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
      <FacilityMarkers
        facilities={facilities}
        selectedId={selected?.kind === "facility" ? selected.facility.id : null}
        onSelect={(facility) => onSelect({ kind: "facility", facility })}
      />
      <ReportLayer
        squares={squares}
        facilities={landmarks}
        selected={selected?.kind === "square" ? selected.square.cell : null}
        onSelect={(square) => onSelect({ kind: "square", square })}
      />
      <HotspotLayer
        groups={groups}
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

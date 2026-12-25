import type { Map as LeafletMap } from "leaflet";
import type { Ref } from "react";
import { Circle } from "react-leaflet";

import { BaseMap } from "../../components/maps/BaseMap";
import { FacilityMarkers } from "../../components/maps/FacilityMarkers";
import { MapPin } from "../../components/maps/MapPin";
import type { Point } from "../../services/area";
import type { Facility } from "./FacilityCard";

type NearbyMapProps = {
  /** The chosen position, its name, and how exact it is in metres when a device found it. */
  position: { point: Point; label: string; accuracy: number | null } | null;
  zoom: number;
  zoomKey: string;
  facilities: Facility[];
  selectedId: string | null;
  onPick: (point: Point) => void;
  onSelect: (facility: Facility) => void;
  className: string;
  ref: Ref<LeafletMap>;
};

/** In its own file, so that the list does not wait for Leaflet. */
export default function NearbyMap({
  position,
  zoom,
  zoomKey,
  facilities,
  selectedId,
  onPick,
  onSelect,
  className,
  ref,
}: NearbyMapProps) {
  return (
    <BaseMap
      ref={ref}
      label="Map of nearby help"
      center={position?.point}
      zoom={zoom}
      zoomKey={zoomKey}
      onPick={onPick}
      picturesFailedHint={
        <>
          The list <span className="lg:hidden">below </span>still works.
        </>
      }
      className={className}
    >
      {position && <MapPin point={position.point} label={position.label} />}
      {position && position.accuracy !== null && (
        // She is somewhere in this circle.
        <Circle
          center={[position.point.lat, position.point.lon]}
          radius={position.accuracy}
          interactive={false} // a press in the circle is a press on the map
          className="fill-plum stroke-plum" // inside pathOptions, Leaflet would not use it
          pathOptions={{ weight: 2, fillOpacity: 0.1 }}
        />
      )}
      <FacilityMarkers facilities={facilities} selectedId={selectedId} onSelect={onSelect} />
    </BaseMap>
  );
}

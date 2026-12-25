import { latLng, type Map as LeafletMap } from "leaflet";
import { type Ref, useEffect } from "react";
import { Circle, useMap } from "react-leaflet";

import { BaseMap } from "../../components/maps/BaseMap";
import { FacilityMarkers } from "../../components/maps/FacilityMarkers";
import { MapPin } from "../../components/maps/MapPin";
import type { Point } from "../../services/area";
import type { Facility } from "./FacilityCard";

type NearbyMapProps = {
  /** The chosen position, its name, and how exact it is in metres when a device found it. */
  position: { point: Point; label: string; accuracy: number | null } | null;
  zoom: number;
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
      onPick={onPick}
      picturesFailedHint={
        <>
          The list <span className="lg:hidden">below </span>still works.
        </>
      }
      className={className}
    >
      {position && <MapPin point={position.point} label={position.label} />}
      {position?.accuracy && <AccuracyCircle point={position.point} metres={position.accuracy} />}
      <FacilityMarkers facilities={facilities} selectedId={selectedId} onSelect={onSelect} />
    </BaseMap>
  );
}

/** She is somewhere in this circle. When it is larger than the map, the map zooms out once to show it. */
function AccuracyCircle({ point: { lat, lon }, metres }: { point: Point; metres: number }) {
  const map = useMap();
  useEffect(() => {
    const zoom = map.getBoundsZoom(latLng(lat, lon).toBounds(metres * 2));
    if (zoom < map.getZoom()) map.setView([lat, lon], zoom);
  }, [map, lat, lon, metres]);
  return (
    <Circle
      center={[lat, lon]}
      radius={metres}
      interactive={false} // a press in the circle is a press on the map
      className="fill-plum stroke-plum" // inside pathOptions, Leaflet would not use it
      pathOptions={{ weight: 2, fillOpacity: 0.1 }}
    />
  );
}

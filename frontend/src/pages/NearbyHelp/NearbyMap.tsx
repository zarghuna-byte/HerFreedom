import type { Map as LeafletMap } from "leaflet";
import type { Ref } from "react";

import { BaseMap } from "../../components/maps/BaseMap";
import { FacilityMarkers } from "../../components/maps/FacilityMarkers";
import { MapPin } from "../../components/maps/MapPin";
import type { Point } from "../../services/area";
import type { Facility } from "./FacilityCard";

type NearbyMapProps = {
  /** The chosen position and its name. */
  position: { point: Point; label: string } | null;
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
      <FacilityMarkers facilities={facilities} selectedId={selectedId} onSelect={onSelect} />
    </BaseMap>
  );
}

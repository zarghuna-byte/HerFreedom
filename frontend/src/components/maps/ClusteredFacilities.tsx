import { useMemo } from "react";
import { useMap } from "react-leaflet";

import { openCluster, useClusters } from "./clusters";
import { ClusterMarker } from "./ClusterMarker";
import { FACILITY_TYPES } from "./facility-types";
import { FacilityMarkers, type MapFacility } from "./FacilityMarkers";

type ClusteredFacilitiesProps<T extends MapFacility> = {
  facilities: T[];
  selectedId: string | null;
  onSelect: (facility: T) => void;
};

/** The places of a map with thousands of them. A place that she chose is always drawn by itself. */
export function ClusteredFacilities<T extends MapFacility>({
  facilities,
  selectedId,
  onSelect,
}: ClusteredFacilitiesProps<T>) {
  const map = useMap();
  const clusters = useClusters(facilities);
  const alone = useMemo(() => {
    const found = clusters.flatMap(({ items }) => (items.length === 1 ? items : []));
    const chosen = facilities.find(({ id }) => id === selectedId);
    return chosen && !found.includes(chosen) ? [...found, chosen] : found;
  }, [clusters, facilities, selectedId]);
  return (
    <>
      <FacilityMarkers facilities={alone} selectedId={selectedId} onSelect={onSelect} />
      {clusters
        .filter(({ items }) => items.length > 1)
        .map((cluster) => (
          <ClusterMarker
            key={cluster.key}
            point={cluster.point}
            count={cluster.items.length}
            shape="round"
            label={`${cluster.items.length} places: ${typesIn(cluster.items)}. Press to come closer.`}
            onPress={() => openCluster(map, cluster)}
          />
        ))}
    </>
  );
}

const typesIn = (facilities: MapFacility[]) =>
  [...new Set(facilities.map(({ type }) => FACILITY_TYPES[type].label.toLowerCase()))].join(", ");

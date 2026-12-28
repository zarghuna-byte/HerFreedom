import { CircleMarker, Pane, useMap } from "react-leaflet";

import { openCluster, useClusters } from "./clusters";
import { ClusterMarker } from "./ClusterMarker";
import { type Collision, severitiesInWords } from "./collisions";

type CollisionLayerProps = {
  collisions: Collision[];
  selectedId: number | null;
  onSelect: (collision: Collision) => void;
};

/** Size and filling tell the severities apart, and no colour says "danger". The legend has the same signs. */
const LOOK = {
  1: { radius: 8, weight: 3, className: "fill-plum stroke-plum" },
  2: { radius: 6.5, weight: 3, className: "fill-rose stroke-plum" },
  3: { radius: 5, weight: 2, className: "fill-white stroke-plum" },
};

/** Past road collisions, in groups until she is close. */
export function CollisionLayer({ collisions, selectedId, onSelect }: CollisionLayerProps) {
  const map = useMap();
  const clusters = useClusters(collisions, 72, 4);
  return (
    // Under the places and the reports, so that it never hides them.
    <Pane name="collisions" style={{ zIndex: 440 }}>
      <Dots clusters={clusters.flatMap(({ items }) => (items.length === 1 ? items : []))} {...{ selectedId, onSelect }} />
      {clusters
        .filter(({ items }) => items.length > 1)
        .map((cluster) => (
          <ClusterMarker
            key={cluster.key}
            point={cluster.point}
            count={cluster.items.length}
            shape="diamond"
            label={`${cluster.items.length} past road collisions: ${severitiesInWords(cluster.items)}. Press to come closer.`}
            onPress={() => openCluster(map, cluster)}
          />
        ))}
    </Pane>
  );
}

type DotsProps = Pick<CollisionLayerProps, "selectedId" | "onSelect"> & { clusters: Collision[] };

function Dots({ clusters, selectedId, onSelect }: DotsProps) {
  return clusters.map((one) => (
    <CircleMarker
      key={one.id}
      center={[one.lat, one.lon]}
      pane="collisions"
      bubblingMouseEvents={false}
      fillOpacity={1}
      {...LOOK[one.severity]}
      {...(one.id === selectedId && { weight: 6 })}
      eventHandlers={{ click: () => onSelect(one) }}
    />
  ));
}

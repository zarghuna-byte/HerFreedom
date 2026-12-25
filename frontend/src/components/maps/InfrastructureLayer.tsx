import type { Polyline as LeafletPolyline } from "leaflet";
import { useMemo, useRef } from "react";
import { Pane, Polyline } from "react-leaflet";

import type { components } from "../../services/api-types";
import type { Point } from "../../services/area";
import { STREET_STROKES, STREET_WORDS, type StreetStatus, type StreetTopic } from "./layer-signs";
import { useShapeName } from "./shape";

export type StreetFeature = components["schemas"]["LayerFeature"];

/** What the map knows about the street at one point. */
export type Street = { point: Point } & Record<StreetTopic, StreetStatus>;

type InfrastructureLayerProps = {
  topic: StreetTopic;
  /** The `features` of `/api/map/layers`. */
  features: StreetFeature[];
  onPress: (street: Street) => void;
};

/**
 * Mapped walkways or mapped lighting, for use inside `BaseMap`. A street that nobody has mapped has no line, so put
 * `streetLegend` next to the map: no line does not mean "no walkway" or "not lit". The places are `FacilityMarkers`.
 * Keep it mounted and give it no features to hide it.
 */
export function InfrastructureLayer({ topic, features, onPress }: InfrastructureLayerProps) {
  return (
    <Pane name={`streets-${topic}`} style={{ zIndex: topic === "lit" ? 405 : 410 }}>
      {features.map((feature) => {
        const { walkway, lit } = feature.properties;
        if (feature.properties[topic] === "unknown") return null;
        return <Streets key={`${walkway} ${lit}`} topic={topic} feature={feature} onPress={onPress} />;
      })}
    </Pane>
  );
}

type StreetsProps = { topic: StreetTopic; feature: StreetFeature; onPress: (street: Street) => void };

/** All streets with the same two values are one shape. Thousands of shapes would make the map slow. */
function Streets({ topic, feature: { geometry, properties }, onPress }: StreetsProps) {
  const lines = useMemo(
    () => geometry.coordinates.map((line) => line.map(([lon, lat]) => [lat, lon] as [number, number])),
    [geometry],
  );
  const shape = useRef<LeafletPolyline>(null);
  const status = properties[topic] as Exclude<StreetStatus, "unknown">;
  useShapeName(shape, { label: STREET_WORDS[topic][status] });
  const [lowest, ...others] = STREET_STROKES[topic][status];
  return (
    <>
      <Polyline
        {...lowest!}
        ref={shape}
        positions={lines}
        bubblingMouseEvents={false} // or the map would count the press too, and ask about the area
        eventHandlers={{
          click: ({ latlng }) => onPress({ point: { lat: latlng.lat, lon: latlng.lng }, ...properties }),
        }}
      />
      {others.map((stroke) => (
        <Polyline key={stroke.className} {...stroke} positions={lines} interactive={false} />
      ))}
    </>
  );
}

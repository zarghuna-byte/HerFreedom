import { type FitBoundsOptions, latLngBounds, type Map as LeafletMap } from "leaflet";
import { type ReactNode, type Ref, useEffect, useState } from "react";
import { Pane, useMap } from "react-leaflet";

import { BaseMap } from "../../components/maps/BaseMap";
import { FacilityMarkers, type MapFacility } from "../../components/maps/FacilityMarkers";
import { MapPin } from "../../components/maps/MapPin";
import type { RouteId } from "../../components/maps/route-lines";
import { RouteLayer } from "../../components/maps/RouteLayer";
import type { Point } from "../../services/area";
import { END_LABELS, END_SIGNS, ENDS, type Option, type Stop } from "./trip";

type RouteMapProps = {
  stops: { origin: Stop; destination: Stop };
  options: Option[];
  selectedId: RouteId | null;
  selectedStreet: number | null;
  /** Without it, a press on a route is a press on the map. */
  onSelect?: (id: RouteId, street: number | null) => void;
  /** Without it, a press on the map does nothing. */
  onPick?: (point: Point) => void;
  places: MapFacility[];
  /** As for `BaseMap`. */
  fill?: boolean;
  controls?: ReactNode;
  overlay?: ReactNode;
  answer?: ReactNode;
  className: string;
  ref: Ref<LeafletMap>;
};

/** In its own file, so that the form and the routes in words do not wait for Leaflet. */
export default function RouteMap({
  stops,
  options,
  selectedId,
  selectedStreet,
  onSelect,
  onPick,
  places,
  fill,
  controls,
  overlay,
  answer,
  className,
  ref,
}: RouteMapProps) {
  const [placeId, setPlaceId] = useState<string | null>(null);
  const chosen = ENDS.flatMap((end) => stops[end].point ?? []);
  return (
    <BaseMap
      ref={ref}
      label="Map of your routes"
      onPick={onPick}
      picturesFailedHint="The search and the routes still work."
      className={className}
      {...{ fill, controls, overlay, answer }}
    >
      <ShowRoutes options={options} />
      {options.length === 0 && <ShowStops points={chosen} />}
      <RouteLayer
        routes={options}
        selectedId={selectedId}
        selectedSegment={selectedStreet}
        avoid={chosen}
        onSelect={onSelect}
      />
      {/* Above the lines (400) and under the other signs (600), so that no place hides the letter of a route. */}
      <Pane name="places" style={{ zIndex: 590 }}>
        <FacilityMarkers facilities={places} selectedId={placeId} onSelect={({ id }) => setPlaceId(id)} />
      </Pane>
      {ENDS.map((end) => {
        const { point, text } = stops[end];
        return (
          point && (
            <MapPin
              key={end}
              point={point}
              label={`${END_LABELS[end]}: ${text}`}
              className={`${END_SIGNS[end].className} ring-4 ring-rose`}
            >
              {END_SIGNS[end].sign}
            </MapPin>
          )
        );
      })}
    </BaseMap>
  );
}

/** Pixels between the points and the sides of the map. The buttons for the zoom are on the right, and grow with the text. */
function room(): FitBoundsOptions {
  const textSize = parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
  return { paddingTopLeft: [28, 36], paddingBottomRight: [28 + 2.875 * textSize, 36] };
}

/** Moves the map once, when new routes arrive. After that the view is hers. */
function ShowRoutes({ options }: { options: Option[] }) {
  const map = useMap();
  useEffect(() => {
    const points = options.flatMap(({ segments }) => segments.flatMap(({ geometry }) => geometry));
    if (points.length) map.fitBounds(boundsOf(points), { ...room(), maxZoom: 17 });
  }, [map, options]);
  return null;
}

/** Moves the map only when an end that she chose is outside the view, and never closer. So a press moves nothing. */
function ShowStops({ points }: { points: Point[] }) {
  const map = useMap();
  const key = JSON.stringify(points);
  useEffect(() => {
    const chosen = JSON.parse(key) as Point[];
    if (!chosen.length || map.getBounds().contains(boundsOf(chosen))) return;
    map.fitBounds(boundsOf(chosen), { ...room(), maxZoom: map.getZoom() });
  }, [map, key]);
  return null;
}

const boundsOf = (points: Point[]) => latLngBounds(points.map(({ lat, lon }) => [lat, lon]));

import { Fragment, useState } from "react";
import { Pane, Polyline, useMapEvents } from "react-leaflet";

import type { Point } from "../../services/area";
import { MapPin } from "./MapPin";
import { ROUTE_LINES, type RouteId } from "./route-lines";

/** What the map needs to know about a route. A `RouteOption` of the API has all of it. */
export type MapRoute = { id: RouteId; segments: { geometry: Point[] }[] };

type RouteLayerProps = {
  routes: MapRoute[];
  /** This route is on top where routes share a street, and its line is wider. */
  selectedId: RouteId | null;
  /** The number of a segment of the selected route. */
  selectedSegment: number | null;
  /** Points with a sign of their own, such as the start. The letters of the routes keep away from them. */
  avoid?: Point[];
  /**
   * A press on a street gives its route and its number. A press on the letter gives the route alone.
   * Without it, a press on a line is a press on the map. Give the same choice in a list next to the map.
   */
  onSelect?: (id: RouteId, segment: number | null) => void;
};

const PRESS_WIDTH = 24; // a line of 5 pixels is too thin for a finger

/** The routes of one comparison, for use inside `BaseMap`. `route-lines.tsx` says how each one looks. */
export function RouteLayer({ routes, selectedId, selectedSegment, avoid = [], onSelect }: RouteLayerProps) {
  const map = useMapEvents({ zoomend: () => setZoom(map.getZoom()) });
  const [zoom, setZoom] = useState(map.getZoom());
  const letters = letterPoints(routes, avoid, ({ lat, lon }) => map.project([lat, lon], zoom));
  // Leaflet draws in the order in which lines arrive. So the selected route comes last, and a route whose place in
  // that order changes is drawn anew: its key changes.
  const inOrder = [...routes.filter(({ id }) => id !== selectedId), ...routes.filter(({ id }) => id === selectedId)];
  const marked = routes.find(({ id }) => id === selectedId)?.segments[selectedSegment ?? -1];

  return (
    <>
      {/* Under the lines, so that the pattern of the route stays visible on it. */}
      <Pane name="street-mark" style={{ zIndex: 390 }}>
        {marked && (
          <Polyline
            key={`${selectedId}-${selectedSegment}`}
            positions={line(marked.geometry)}
            className="street-mark stroke-berry"
            weight={22}
            interactive={false}
          />
        )}
      </Pane>
      {inOrder.map(({ id, segments }) => {
        const selected = id === selectedId;
        const { line: colour, edge, dash } = ROUTE_LINES[id];
        const whole = segments.map(({ geometry }) => line(geometry)).flat();
        return (
          <Fragment key={`${id}-${selected}-${!!onSelect}`}>
            <Polyline positions={whole} className={edge} weight={selected ? 11 : 8} opacity={1} interactive={false} />
            <Polyline
              positions={whole}
              className={`route-${id} ${colour}`}
              weight={selected ? 7 : 5}
              opacity={1}
              dashArray={dash}
              interactive={false}
            />
            {onSelect &&
              segments.map(({ geometry }, index) => (
                <Polyline
                  key={index}
                  positions={line(geometry)}
                  className={`press-${id}`}
                  weight={PRESS_WIDTH}
                  opacity={0}
                  bubblingMouseEvents={false} // or the press would also choose a point on the map
                  eventHandlers={{ click: () => onSelect(id, index) }}
                />
              ))}
          </Fragment>
        );
      })}
      {routes.map(({ id }, index) => (
        <MapPin
          key={`${id}-${!!onSelect}`}
          point={letters[index]!}
          label={`Option ${id}`}
          className={`${ROUTE_LINES[id].sign} rounded-[8px]!`} // a square, because the signs of places are round
          selected={id === selectedId}
          onPress={onSelect && (() => onSelect(id, null))}
        >
          <span className="text-[18px] font-bold">{id}</span>
        </MapPin>
      ))}
    </>
  );
}

const line = (points: Point[]): [number, number][] => points.map(({ lat, lon }) => [lat, lon]);

type Pixels = { x: number; y: number };

const SIGN_SPACE = 44; // pixels between the middles of two signs, so that both can be read

/**
 * Where the letter of each route goes: on a stretch where the route is alone, as far as possible from the other signs.
 * When there is no room for it there, it goes on a street that the route shares. A letter under another one would hide
 * a whole route.
 */
export function letterPoints(routes: MapRoute[], avoid: Point[], toPixels: (point: Point) => Pixels): Point[] {
  const signs = avoid.map(toPixels);
  const room = (point: Point) => {
    const { x, y } = toPixels(point);
    return Math.min(...signs.map((sign) => Math.hypot(sign.x - x, sign.y - y)));
  };
  const roomiest = (points: Point[]) =>
    points.reduce((best, point) => (room(point) > room(best) ? point : best), points[0]!);

  return routes.map((route) => {
    const taken = new Set(routes.filter((other) => other !== route).flatMap((other) => stepsOf(other).map(({ key }) => key)));
    const steps = stepsOf(route);
    const own = steps.filter(({ key }) => !taken.has(key));
    let point = roomiest((own.length ? own : steps).map(({ middle }) => middle));
    if (room(point) < SIGN_SPACE) point = roomiest(steps.map(({ middle }) => middle));
    signs.push(toPixels(point));
    return point;
  });
}

/**
 * The line from point to point. The key is the same in both directions. The same street can be cut into other segments
 * on another route, so only these small steps can tell what two routes share.
 */
function stepsOf({ segments }: MapRoute): { key: string; middle: Point }[] {
  return segments.flatMap(({ geometry }) =>
    geometry.slice(1).map((to, index) => {
      const from = geometry[index]!;
      return {
        key: [`${from.lat},${from.lon}`, `${to.lat},${to.lon}`].sort().join(" "),
        middle: { lat: (from.lat + to.lat) / 2, lon: (from.lon + to.lon) / 2 },
      };
    }),
  );
}

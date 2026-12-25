import "leaflet/dist/leaflet.css";

import { type LatLngBoundsLiteral, Map as LeafletMap, type TileLayer as LeafletTileLayer } from "leaflet";
import { type ReactNode, type Ref, useEffect, useId, useImperativeHandle, useRef, useState } from "react";
import { MapContainer, TileLayer, useMap, useMapEvents } from "react-leaflet";
import { Link } from "react-router";

import { type Bounds, isInside, PESHAWAR, type Point } from "../../services/area";
import { Button } from "../common/Button";
import { Icon } from "../common/Icon";

// The server allows pictures from this host only: SHEROUTE_TILE_HOST. See `.env.example`.
const TILE_URL: string = import.meta.env.VITE_TILE_URL || "https://tile.openstreetmap.org/{z}/{x}/{y}.png";
const TILE_HOST = new URL(TILE_URL).host;
const PICTURES_LIMIT_MS = 10_000;

const LINK = "font-semibold underline decoration-berry underline-offset-4";

type BaseMapProps = {
  /** What the map shows, for screen readers. */
  label: string;
  /** The map moves here when these numbers change, and at no other time. So new data never moves it. */
  center?: Point;
  zoom?: number;
  /** The area that has data. The map stays close to it, and a press outside gives no point. */
  bounds?: Bounds;
  /** Called with the point the user pressed. Also give a way without a pointer, such as `PlaceSearch`. */
  onPick?: (point: Point) => void;
  /** Pins and layers: `MapPin`, `FacilityMarkers`, or anything from `react-leaflet`. */
  children?: ReactNode;
  /** Follows "The map pictures could not be loaded." Say what still works. */
  picturesFailedHint?: ReactNode;
  /** Sets the height. */
  className?: string;
  /** For a move that the user asks for with a press, such as "show this on the map". */
  ref?: Ref<LeafletMap>;
};

/**
 * A map that never holds the page: one finger and the mouse wheel scroll the page, two fingers move the map.
 * Keep it mounted while its data loads, or the user loses the view she moved to. It loads Leaflet, so import it
 * only from a file that a page loads with `lazy`, inside `MapSlot`.
 */
export function BaseMap({
  label,
  bounds = PESHAWAR,
  center = middleOf(bounds),
  zoom = 13,
  onPick,
  children,
  picturesFailedHint,
  className = "h-72",
  ref,
}: BaseMapProps) {
  const [map, setMap] = useState<LeafletMap | null>(null);
  const [pictures, setPictures] = useState<LeafletTileLayer | null>(null);
  const [picturesFailed, setPicturesFailed] = useState(false);
  const [pressedOutside, setPressedOutside] = useState(false);
  const [still] = useState(prefersReducedMotion);
  const hintId = useId();
  useImperativeHandle(ref, () => map!, [map]);

  useEffect(() => {
    // A zoom that is still running when the map goes away ends in a timer, and Leaflet then looks for the
    // elements that it has removed. It has no public way to stop that.
    return () => void (map && Object.assign(map, { _animatingZoom: false }));
  }, [map]);

  useEffect(() => {
    if (!map) return;
    const container = map.getContainer();
    container.setAttribute("role", "region");
    container.setAttribute("aria-label", label);
    container.setAttribute("aria-describedby", hintId);
  }, [map, label, hintId]);

  function pick(point: Point) {
    if (!onPick) return;
    const inside = isInside(point, bounds);
    setPressedOutside(!inside);
    if (inside) onPick(point);
  }

  return (
    <div>
      {/* `isolate`: the layers of Leaflet have high numbers, and none may cover a dialog or the bottom bar. */}
      <div
        className={`relative isolate [&_.leaflet-container]:[touch-action:pan-x_pan-y]! ${className}`}
        onPointerDownCapture={(event) => {
          if (event.pointerType === "mouse") map?.dragging.enable();
          else map?.dragging.disable();
        }}
      >
        <MapContainer
          ref={setMap}
          className="size-full rounded-card border border-rose"
          center={[center.lat, center.lon]}
          zoom={zoom}
          minZoom={10}
          maxBounds={roomAround(bounds)}
          zoomControl={false}
          attributionControl={false}
          scrollWheelZoom={false}
          doubleClickZoom={!onPick} // the first press of the two would already choose a point
          zoomAnimation={!still}
          fadeAnimation={!still}
          markerZoomAnimation={!still}
          inertia={!still}
        >
          <TileLayer ref={setPictures} url={TILE_URL} maxZoom={19} />
          {pictures && <WatchPictures layer={pictures} onChange={setPicturesFailed} />}
          <MoveTo center={center} zoom={zoom} />
          <Presses onPress={pick} />
          {still && <NoSliding />}
          {children}
        </MapContainer>

        <div className="absolute top-2 right-2 z-1000 flex flex-col gap-2">
          <ZoomButton icon="plus" label="Zoom in" onClick={() => map?.zoomIn()} />
          <ZoomButton icon="minus" label="Zoom out" onClick={() => map?.zoomOut()} />
        </div>

        <div
          role="status"
          className="pointer-events-none absolute inset-x-2 bottom-2 z-1000 space-y-2 text-sm *:rounded-control *:bg-amber-soft *:px-3 *:py-2 *:text-amber *:shadow-raised"
        >
          {picturesFailed && (
            // Kept low, because on a phone a taller note would cover the pin in the middle of the map.
            <p>
              The map pictures could not be loaded. {picturesFailedHint}{" "}
              <button
                type="button"
                className="pointer-events-auto min-h-6 cursor-pointer font-semibold underline underline-offset-4"
                onClick={() => pictures?.redraw()}
              >
                Load the pictures again
              </button>
            </p>
          )}
          {pressedOutside && <p>This point is outside the area that SheRoute covers. Choose one inside it.</p>}
        </div>
      </div>

      <div className="mt-2 space-y-1 text-sm">
        <p id={hintId}>
          <span className="hidden pointer-coarse:inline">Move the map with two fingers.</span>
          <span className="pointer-coarse:hidden">Drag the map to move it, or use the arrow keys and + or - on it.</span>
        </p>
        <p>
          ©{" "}
          <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer" className={LINK}>
            OpenStreetMap contributors <span className="sr-only">(opens in a new tab)</span>
          </a>
        </p>
        <p>
          The map pictures come from {TILE_HOST}. It can see your IP address and the area you look at.{" "}
          <Link to="/app/settings#privacy" className={LINK}>
            Privacy settings
          </Link>
        </p>
      </div>
    </div>
  );
}

function ZoomButton({ icon, label, onClick }: { icon: "plus" | "minus"; label: string; onClick: () => void }) {
  return (
    <Button variant="secondary" aria-label={label} className="size-11 border-plum! p-0! shadow-raised" onClick={onClick}>
      <Icon name={icon} />
    </Button>
  );
}

function MoveTo({ center: { lat, lon }, zoom }: { center: Point; zoom: number }) {
  const map = useMap();
  useEffect(() => void map.setView([lat, lon], zoom), [map, lat, lon, zoom]);
  return null;
}

function Presses({ onPress }: { onPress: (point: Point) => void }) {
  useMapEvents({
    click: ({ latlng }) => onPress({ lat: aboutOneMetre(latlng.lat), lon: aboutOneMetre(latlng.lng) }),
  });
  return null;
}

/** Tells when no picture of the current view arrived. One missing picture among others is not worth a message. */
function WatchPictures({ layer, onChange }: { layer: LeafletTileLayer; onChange: (failed: boolean) => void }) {
  const anyArrived = useRef(false);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);

  useEffect(() => {
    const start = () => {
      anyArrived.current = false;
      clearTimeout(timer.current);
      timer.current = setTimeout(() => onChange(true), PICTURES_LIMIT_MS);
    };
    const arrived = () => {
      anyArrived.current = true;
      clearTimeout(timer.current);
      onChange(false);
    };
    const finished = () => {
      clearTimeout(timer.current);
      if (!anyArrived.current) onChange(true);
    };
    if (layer.isLoading()) start(); // the first pictures were asked for before this ran
    layer.on({ loading: start, tileload: arrived, load: finished });
    return () => {
      clearTimeout(timer.current);
      layer.off({ loading: start, tileload: arrived, load: finished });
    };
  }, [layer, onChange]);

  return null;
}

/** Leaflet has no setting that stops the map from sliding when it moves, for example with the arrow keys. */
function NoSliding() {
  const map = useMap();
  useEffect(() => {
    map.panBy = (offset, options) => LeafletMap.prototype.panBy.call(map, offset, { ...options, animate: false });
  }, [map]);
  return null;
}

function prefersReducedMotion(): boolean {
  return window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
}

function middleOf({ west, south, east, north }: Bounds): Point {
  return { lat: (south + north) / 2, lon: (west + east) / 2 };
}

/** The area with some space on each side, so that a place at the edge can still be in the middle of the map. */
function roomAround({ west, south, east, north }: Bounds): LatLngBoundsLiteral {
  const [x, y] = [(east - west) / 4, (north - south) / 4];
  return [
    [south - y, west - x],
    [north + y, east + x],
  ];
}

const aboutOneMetre = (degrees: number) => Math.round(degrees * 1e5) / 1e5;

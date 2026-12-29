import "leaflet/dist/leaflet.css";

import { type LatLngBoundsLiteral, Map as LeafletMap, type TileLayer as LeafletTileLayer } from "leaflet";
import { type ReactNode, type Ref, useEffect, useId, useImperativeHandle, useRef, useState } from "react";
import { MapContainer, TileLayer, useMap, useMapEvents } from "react-leaflet";

import { type Bounds, isInside, LEEDS, type Point } from "../../services/area";
import { Button } from "../common/Button";
import { Icon, type IconName } from "../common/Icon";
import { MapNotes, TILE_URL } from "./MapNotes";

const PICTURES_LIMIT_MS = 10_000;

/**
 * The page can move after a press, so the second tap of a double tap would land on another place of the map. Within
 * this time it is the same press. The time decides and not `event.detail`, because not every phone counts taps.
 */
const SAME_PRESS_MS = 500;

type BaseMapProps = {
  /** What the map shows, for screen readers. */
  label: string;
  /** The map moves here when these numbers change, and at no other time. So new data never moves it. */
  center?: Point;
  /** Used at the start and when this number changes. A new `center` alone keeps the zoom that the user chose. */
  zoom?: number;
  /**
   * For a page that says itself when `zoom` counts. With it, the map goes to `center` and `zoom` each time this value
   * changes, also when the place is the same as before. A new `center` or `zoom` alone keeps the zoom of the user.
   */
  zoomKey?: string | number;
  /** A new `zoom` never takes the map further away than she is now. */
  onlyCloser?: boolean;
  /** The area that has data. The map stays close to it, and a press outside gives no point. */
  bounds?: Bounds;
  /** Called with the point the user pressed. Also give a way without a pointer, such as `PlaceSearch`. */
  onPick?: (point: Point) => void;
  /** Pins and layers: `MapPin`, `FacilityMarkers`, or anything from `react-leaflet`. */
  children?: ReactNode;
  /** Stands directly under the map and above its notes, so that the answer to a press is on the same screen. */
  answer?: ReactNode;
  /** The map fills its parent from `lg` on, and what belongs to it lies on it. Below `lg` it has the height of `className`. */
  fill?: boolean;
  /** With `fill`: on the map at the lower left, under the answer. For the legend. */
  overlay?: ReactNode;
  /** More buttons under those for the zoom. */
  controls?: ReactNode;
  /** Follows "The map pictures could not be loaded." Say what still works. */
  picturesFailedHint?: ReactNode;
  /** Sets the height. Give the same one to `MapSlot`. */
  className?: string;
  /** For a move that the user asks for with a press, such as "show this on the map". */
  ref?: Ref<LeafletMap>;
};

/**
 * A map that never holds the page: one finger and the mouse wheel scroll the page, two fingers move the map.
 * Keep it mounted while its data loads, or the user loses the view she moved to. It loads Leaflet, so import it
 * only from a file that a page loads with `lazyMap`, inside `MapSlot`.
 */
export function BaseMap({
  label,
  bounds = LEEDS,
  center = middleOf(bounds),
  zoom = 13,
  zoomKey = zoom,
  onlyCloser = false,
  onPick,
  children,
  answer,
  fill = false,
  overlay,
  controls,
  picturesFailedHint,
  className = "h-72",
  ref,
}: BaseMapProps) {
  const [map, setMap] = useState<LeafletMap | null>(null);
  const [pictures, setPictures] = useState<LeafletTileLayer | null>(null);
  const [picturesFailed, setPicturesFailed] = useState(false);
  const [pressedOutside, setPressedOutside] = useState(false);
  const [still] = useState(prefersReducedMotion);
  const outsideRef = useRef<HTMLParagraphElement>(null);
  const answerRef = useRef<HTMLDivElement>(null);
  const lastPress = useRef(-Infinity);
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

  /** She presses on the map or on a mark. The reply can be below the screen or under the bar, so it comes into view. */
  function beforePress() {
    setPressedOutside(false);
    setTimeout(() => (outsideRef.current ?? answerRef.current)?.scrollIntoView({ block: "nearest" })); // when it is there
  }

  /** `detail` is 0 for a key or a screen reader. There is no finger on the screen then, and each press counts. */
  function isSamePress({ detail, timeStamp }: Pick<UIEvent, "detail" | "timeStamp">) {
    return detail > 0 && timeStamp - lastPress.current < SAME_PRESS_MS;
  }

  function pick(point: Point) {
    if (!onPick) return;
    const inside = isInside(point, bounds);
    setPressedOutside(!inside);
    if (inside) onPick(point);
  }

  return (
    <div className={fill ? "relative lg:flex lg:h-full lg:flex-col" : undefined}>
      {/* `isolate`: the layers of Leaflet have high numbers, and none may cover a dialog or the bottom bar. */}
      <div
        className={`relative isolate ${fill ? "lg:min-h-0 lg:flex-1" : "max-h-(--free-height)"} [&_.leaflet-container]:[touch-action:pan-x_pan-y]! ${className}`}
        onPointerDownCapture={(event) => {
          if (event.pointerType === "mouse") map?.dragging.enable();
          else map?.dragging.disable();
        }}
        onClickCapture={(event) => {
          // Not for the zoom buttons.
          if (!map?.getContainer().contains(event.target as Node) || wasMoved(map)) return;
          if (onPick && isSamePress(event)) event.stopPropagation();
          else beforePress();
          if (event.detail) lastPress.current = event.timeStamp;
        }}
        // A map that opened without `onPick` still zooms by a double press when it gets one.
        onDoubleClickCapture={(event) => onPick && event.stopPropagation()}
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
          <MoveTo center={center} zoom={zoom} zoomKey={zoomKey} onlyCloser={onlyCloser} />
          <Presses onPress={pick} />
          {still && <NoSliding />}
          {children}
        </MapContainer>

        <div className="absolute top-2 right-2 z-1000 flex flex-col gap-2">
          <ZoomButton icon="plus" label="Zoom in" onClick={() => map?.zoomIn()} />
          <ZoomButton icon="minus" label="Zoom out" onClick={() => map?.zoomOut()} />
          {controls}
        </div>
      </div>

      {/* On the map, at its lower edge. With large text on a phone, and on a low screen, there is no room for it beside
          the zoom buttons, so it is under the map. */}
      <div className="relative">
        <div
          role="status"
          className="pointer-events-none inset-x-2 bottom-2 mt-2 space-y-2 text-sm empty:mt-0 *:rounded-control *:bg-amber-soft *:px-3 *:py-2 *:text-amber *:shadow-raised [@media(width>=16rem)_and_(height>=24rem)]:absolute"
        >
          {/* The reply to her press is the closest to the map, so the page moves less to show it. */}
          {pressedOutside && (
            <p ref={outsideRef}>This point is outside the area that SheRoute covers. Choose one inside it.</p>
          )}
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
        </div>
      </div>

      {(answer || overlay) && (
        // The second tap of a double tap on the map can land on a button or a link in here.
        <div
          ref={answerRef}
          className={
            fill
              ? "relative lg:pointer-events-none lg:absolute lg:bottom-14 lg:left-3 lg:z-1000 lg:flex lg:max-h-[calc(100%-5rem)] lg:w-80 lg:flex-col lg:justify-end lg:gap-2 lg:*:pointer-events-auto lg:*:mt-0"
              : undefined
          }
          onClickCapture={(event) => {
            if (!isSamePress(event)) return;
            event.preventDefault(); // or the browser still follows a link
            event.stopPropagation();
          }}
        >
          {answer}
          {overlay}
        </div>
      )}
      <MapNotes hintId={hintId} compact={fill} />
    </div>
  );
}

export function ZoomButton({ icon, label, onClick }: { icon: IconName; label: string; onClick: () => void }) {
  return (
    <Button variant="secondary" aria-label={label} className="size-11 border-plum! p-0! shadow-raised" onClick={onClick}>
      <Icon name={icon} />
    </Button>
  );
}

type MoveToProps = { center: Point; zoom: number; zoomKey: string | number; onlyCloser: boolean };

function MoveTo({ center: { lat, lon }, zoom, zoomKey, onlyCloser }: MoveToProps) {
  const map = useMap();
  const lastKey = useRef(zoomKey);
  useEffect(() => {
    const now = map.getZoom();
    map.setView([lat, lon], zoomKey === lastKey.current || (onlyCloser && now > zoom) ? now : zoom);
    lastKey.current = zoomKey;
  }, [map, lat, lon, zoomKey]); // without the other two, which count only together with a new key
  return null;
}

function Presses({ onPress }: { onPress: (point: Point) => void }) {
  useMapEvents({
    click: ({ latlng }) => onPress({ lat: aboutOneMetre(latlng.lat), lon: aboutOneMetre(latlng.lng) }),
  });
  return null;
}

/** Moving the map with the mouse ends in a click too. Leaflet does not count it, but has no public way to ask. */
function wasMoved(map: LeafletMap): boolean {
  return (map as unknown as { _draggableMoved?(map: LeafletMap): boolean })._draggableMoved?.(map) ?? false;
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

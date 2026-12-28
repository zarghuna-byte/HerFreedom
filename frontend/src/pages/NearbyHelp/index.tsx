import { useQuery } from "@tanstack/react-query";
import type { Map as LeafletMap } from "leaflet";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";

import { Button } from "../../components/common/Button";
import { EmptyState } from "../../components/common/EmptyState";
import { ErrorState } from "../../components/common/ErrorState";
import { EvidenceDetails } from "../../components/common/EvidenceBadge";
import { Icon } from "../../components/common/Icon";
import { Skeleton } from "../../components/common/Skeleton";
import { FACILITY_TYPE_KEYS, FACILITY_TYPES, FacilitySign, type FacilityType } from "../../components/maps/facility-types";
import { isRough, LocationMessage } from "../../components/maps/LocationMessage";
import { lazyMap, MapSlot } from "../../components/maps/MapSlot";
import { PlaceSearch } from "../../components/maps/PlaceSearch";
import { roomForSign } from "../../components/maps/room";
import { forOnePerson } from "../../hooks/forOnePerson";
import { isEarlier, useEarlierTime } from "../../hooks/useEarlierTime";
import { NOT_ASKED, useLocation } from "../../hooks/useLocation";
import { api, type ApiError } from "../../services/api";
import type { components } from "../../services/api-types";
import { distance, type Point } from "../../services/area";
import { Directory } from "./Directory";
import { type Facility, FacilityCard, facilityHeadingId } from "./FacilityCard";

const NearbyMap = lazyMap(() => import("./NearbyMap"));

/** Each radius in metres with the zoom of the map that shows it. */
const RADII = [
  { metres: 2_000, zoom: 13 },
  { metres: 5_000, zoom: 12 },
  { metres: 10_000, zoom: 11 },
];
const LIMIT = 30;

/** More than half of the places on the map are stops. Together with them, a hospital did not reach the list. */
const TYPES_AT_FIRST = FACILITY_TYPE_KEYS.filter((type) => type !== "transport");

// On a phone held sideways the whole map is above the Emergency button.
const MAP_HEIGHT =
  "h-64 sm:h-[clamp(11rem,calc(100svh-10.5rem),20rem)] lg:h-[clamp(14rem,calc(100dvh-19rem),32rem)]";

type Position = {
  point: Point;
  /** The name of its pin. */
  label: string;
  /** The name inside a sentence. */
  name: string;
  /** In metres, when her device found it. */
  accuracy: number | null;
  /** When her device found it. */
  foundAt: number | null;
  /** New for each search and each found position. A point that she pressed takes over the one before. */
  view: number;
};

const HERS = { label: "Your position", name: "your position" };
const EARLIER = { label: "Your earlier position", name: "your earlier position" };

export default forOnePerson(NearbyHelp);

function NearbyHelp() {
  // What she typed, chose and moved to lives here and in the parts that stay on the screen. None of it comes from
  // a query, so it is still there after her session ends or the data loads again.
  const location = useLocation();
  const [picked, setPicked] = useState<Position | null>(null);
  const [usesLocation, setUsesLocation] = useState(false);
  const [views, setViews] = useState(0); // goes up each time she chooses a position
  const [ticked, setTicked] = useState<FacilityType[]>([]);
  const [step, setStep] = useState(0);
  const [selected, setSelected] = useState<Facility | null>(null);
  const [last, setLast] = useState<{ point: Point; facilities: Facility[] } | null>(null);
  const [map, setMap] = useState<LeafletMap | null>(null); // null until the file of the map is here
  const mapSection = useRef<HTMLElement>(null);
  const listHeading = useRef<HTMLHeadingElement>(null);
  const locationButton = useRef<HTMLButtonElement>(null);
  const isWide = useIsWide();

  // The last thing she did counts. So a late answer of the browser does not replace a place that she chose meanwhile.
  const { point: found, accuracy, foundAt } = location;
  const chosen: Position | null =
    usesLocation && found ? { ...HERS, point: found, accuracy, foundAt, view: views } : picked;
  const earlier = useEarlierTime(chosen?.foundAt ?? null);
  const position =
    chosen && earlier
      ? { ...chosen, label: `${EARLIER.label} from ${earlier}`, name: `${EARLIER.name} from ${earlier}` }
      : chosen;
  const types = ticked.length ? ticked : TYPES_AT_FIRST;
  const radius = RADII[step]!;
  const wider = RADII[step + 1];
  const within = `within ${distance(radius.metres)}`;
  // The map goes back to the zoom of the list after a search, a found position and a wider search. A press on the map
  // keeps the zoom that she chose, but not one that only the circle needed. The first zoom does not know the size of
  // the map, so it counts again with the map.
  const circleZoom = map && position?.accuracy ? zoomOfCircle(map, position.point, position.accuracy) : Infinity;
  const zoomKey = [map !== null, position?.view ?? 0, step].join();
  const aboutCircle =
    map &&
    circleZoom >= map.getMinZoom() &&
    ` The circle on the map shows where you ${position?.label === HERS.label ? "can be" : "may have been"}.`;

  const nearby = useQuery<Facility[], ApiError>({
    queryKey: ["nearby", position?.point, types, radius.metres],
    queryFn: ({ signal }) => {
      const search: components["schemas"]["NearbySearch"] = {
        point: position!.point,
        types,
        radius_m: radius.metres,
        limit: LIMIT + 1, // one more than the list shows, to know whether there are more
      };
      return api.post("/api/facilities/nearby", search, { signal });
    },
    enabled: position !== null,
    staleTime: Infinity, // her position is not sent again each time she comes back to this tab
    // After a search that failed it is, but not an old one: then only a press sends it.
    refetchOnWindowFocus: () => !isEarlier(position?.foundAt ?? null),
    refetchOnReconnect: () => !isEarlier(position?.foundAt ?? null),
    gcTime: 0, // and it is forgotten when she leaves the page
    meta: { public: true },
  });
  const loaded = position ? nearby.data : undefined;
  if (position && loaded && (loaded !== last?.facilities || position.point !== last.point)) {
    setLast({ point: position.point, facilities: loaded });
  }
  const isSamePosition = last !== null && last.point === position?.point;
  // While a new choice of types loads, and when it cannot load, the last list for the same position still helps.
  const kept =
    !loaded && isSamePosition ? last.facilities.filter(({ type }) => types.includes(type)) : [];
  const facilities = loaded?.slice(0, LIMIT) ?? (kept.length > 0 ? kept.slice(0, LIMIT) : undefined);
  const hasMore = !!loaded && loaded.length > LIMIT;
  // The list can change after she marked an entry. While a new list loads, her entry stays on the map.
  const marked = !facilities || facilities.some(({ id }) => id === selected?.id) ? selected : null;

  function choosePosition(point: Point, label: string, name: string, view: number) {
    setPicked({ point, label, name, accuracy: null, foundAt: null, view });
    setViews(views + 1);
    setUsesLocation(false);
    setSelected(null);
  }

  function pickOnMap(point: Point) {
    const isZoomOfCircle =
      circleZoom < radius.zoom && map!.getZoom() === Math.max(map!.getMinZoom(), circleZoom);
    const view = isZoomOfCircle ? views + 1 : (position?.view ?? 0);
    choosePosition(point, "The point you pressed", "the point you pressed", view);
  }

  function askForLocation() {
    // What is on the screen stays there while the browser is asked, and also when it fails.
    if (usesLocation && found) setPicked({ ...chosen!, ...EARLIER });
    setViews(views + 1);
    setUsesLocation(true);
    location.request();
  }

  /** From the button at the list. What comes of the press is told under the first button. */
  function askAtTheTop() {
    locationButton.current!.focus();
    askForLocation();
  }

  function tick(type: FacilityType) {
    // Always in the order of the list, so the same choice is the same question.
    setTicked(FACILITY_TYPE_KEYS.filter((key) => (key === type ? !ticked.includes(key) : ticked.includes(key))));
    setSelected(null);
  }

  function showOnMap(facility: Facility) {
    setSelected(facility);
    map?.panInside([facility.lat, facility.lon], roomForSign());
    // Without a map, its section says why and has a button to load it again.
    (map?.getContainer() ?? mapSection.current!).scrollIntoView({ block: "nearest" });
  }

  function lookFurther() {
    setStep(step + 1);
    listHeading.current!.focus(); // the button goes away, and the new list starts there
  }

  const lookWider = wider && (
    <Button variant="secondary" onClick={lookFurther}>
      Look within {distance(wider.metres)}
    </Button>
  );
  const only = ticked.length > 0 && `. Only: ${labelsOf(ticked)}`;
  const count = position && !!facilities?.length && (
    <p className="font-semibold">
      {loaded ? (
        <>
          {hasMore ? `The ${LIMIT} closest places` : countOf(facilities)} {within} of{" "}
          <span dir="auto">{position.name}</span>, closest first
        </>
      ) : (
        `${countOf(facilities)} from the last list. There can be more`
      )}
      {only}
    </p>
  );

  const list = (
    <section key="list" aria-labelledby="list-heading" className="lg:col-start-1">
      <h2 id="list-heading" ref={listHeading} tabIndex={-1} className="scroll-mt-6 text-xl">
        Listed places
      </h2>
      <p className="mt-3 rounded-control bg-amber-soft px-4 py-3 font-semibold text-amber">
        A listed place is not a confirmed refuge. Call ahead when you can.
      </p>
      <p className="mt-2 text-sm">
        Not every hospital or clinic has emergency care. Distances are in a straight line, not along the streets.
        “Directions” opens OpenStreetMap with the place as the destination. You type your start there.
      </p>
      <TypeFilter ticked={ticked} onTick={tick} />

      <div role="status" className="mt-5">
        {position && loaded?.length === 0 && (
          <EmptyState title={`Nothing is on the map ${within} for: ${labelsOf(types)}`} action={lookWider}>
            <p>The map is not complete, so there can still be places that it does not show.</p>
            {isRough(position.accuracy) && (
              <p className="mt-2">
                {position.label} is not exact. It can be wrong by about {distance(position.accuracy!)}, so places close
                to it can be missing here.{aboutCircle}
              </p>
            )}
          </EmptyState>
        )}
        {position && nearby.isPending && <LoadingWords atOnce={!isSamePosition || nearby.errorUpdateCount > 0} />}
        {!nearby.isPending && count}
      </div>
      {/* Not announced, or each tick would be announced twice. */}
      {nearby.isPending && count}
      {earlier && (
        <Button variant="secondary" className="mt-3" onClick={askAtTheTop}>
          <Icon name="locate" />
          Use my location
        </Button>
      )}
      <div className="mt-3 space-y-4">
        {!position && <p>Choose a position first. Then the closest places are listed here.</p>}
        {nearby.error && (
          <ErrorState
            message={nearby.error.message}
            onRetry={nearby.error.status === 422 ? undefined : () => void nearby.refetch()}
          />
        )}
        {position && nearby.isPending && (
          <div aria-hidden>
            <Skeleton lines={facilities ? 1 : 6} />
          </div>
        )}
        {position && !!facilities?.length && (
          <>
            {isRough(position.accuracy) && (
              <p className="rounded-control bg-amber-soft px-4 py-3 text-amber">
                {position.label} is not exact, so these distances can be wrong by about {distance(position.accuracy!)}.
                {aboutCircle}
              </p>
            )}
            <ul className="space-y-3">
              {facilities.map((facility) => (
                <li key={facility.id}>
                  <FacilityCard
                    facility={facility}
                    selected={facility.id === marked?.id}
                    onShow={() => showOnMap(facility)}
                  />
                </li>
              ))}
            </ul>
            {hasMore ? <p>{howToSeeMore(ticked, within)}</p> : loaded && lookWider}
            <div className="wrap-anywhere">
              <EvidenceDetails evidence={facilities[0]!.evidence} />
            </div>
          </>
        )}
      </div>
    </section>
  );

  const mapPart = (
    <section
      key="map"
      ref={mapSection}
      aria-labelledby="map-heading"
      className="scroll-mt-4 lg:sticky lg:top-6 lg:col-start-2 lg:row-span-2 lg:row-start-1 lg:self-start"
    >
      <h2 id="map-heading" className="mb-3 text-xl">
        Map
      </h2>
      <MapSlot className={MAP_HEIGHT}>
        <NearbyMap
          ref={setMap}
          className={MAP_HEIGHT}
          position={position}
          zoom={Math.min(radius.zoom, circleZoom)}
          zoomKey={zoomKey}
          facilities={facilities ?? (marked ? [marked] : [])}
          selectedId={marked?.id ?? null}
          onPick={pickOnMap}
          onSelect={setSelected}
        />
      </MapSlot>
      <div className="mt-2 flex flex-wrap items-center gap-x-3">
        <p role="status">
          {map && marked && (
            <>
              Marked on the map: <strong dir="auto">{marked.label}</strong>
            </>
          )}
        </p>
        {map && marked && facilities && (
          <Button
            variant="quiet"
            className="-ml-4"
            onClick={() => document.getElementById(facilityHeadingId(marked.id))?.focus()}
          >
            Go to it in the list
          </Button>
        )}
      </div>
    </section>
  );

  return (
    <div className="space-y-6">
      <h1 className="text-3xl">Nearby Help</h1>
      {/* Here and below: with large text on a narrow phone, the words go under the sign. */}
      <p className="flex flex-wrap gap-3 rounded-card bg-red-soft px-[min(1rem,5vw)] py-4 font-semibold text-red">
        <Icon name="phone" className="mt-0.5" />
        <span className="min-w-min flex-1 basis-0">
          In danger now? Press the red Emergency button at the bottom left of the screen. It shows numbers to call.
        </span>
      </p>

      <p className="max-w-prose">
        Support services that we checked against their own pages come first. Below them, you can look for hospitals,
        pharmacies, police and transport close to a place.
      </p>

      <Directory />

      <div>
        <h2 id="near-heading" className="text-2xl">
          Places close to you
        </h2>
        <p className="mt-1 max-w-prose">
          These come from OpenStreetMap, a map made by volunteers. SheRoute has not checked them, and none of them is
          listed as a support service for women.
        </p>
      </div>
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2 lg:grid-rows-[auto_1fr] lg:gap-8">
        <section key="position" aria-labelledby="position-heading">
          <h2 id="position-heading" className="text-xl">
            Choose a position
          </h2>
          <div className="mt-3 flex flex-wrap gap-2">
            <Button ref={locationButton} aria-describedby="location-use" onClick={askForLocation}>
              <Icon name="locate" />
              Use my location
            </Button>
            {!!facilities?.length && (
              <Button variant="secondary" className="lg:hidden" onClick={() => listHeading.current!.focus()}>
                Go to the list
              </Button>
            )}
          </div>
          <p id="location-use" className="mt-2 text-sm">
            SheRoute asks for your position only when you press this button. It is used to list places and to move the
            map. Then the server of the map pictures can see which area you look at. SheRoute does not save your position.
          </p>
          <LocationMessage location={usesLocation ? location : NOT_ASKED}>
            {map ? "Search for a place or press on the map instead." : "Search for a place instead."}
          </LocationMessage>
          <div className="mt-4">
            <PlaceSearch
              label="Or search for a place in Leeds"
              nearHint="This search finds places by name. To see what is close to you, choose a position first. Then use “Show only” to choose a type."
              onSelect={({ lat, lon, name, name_en }) =>
                choosePosition({ lat, lon }, name_en ?? name, name_en ?? name, views + 1)
              }
            />
          </div>
          <p className={`mt-3 text-sm ${map ? "" : "invisible"}`}>You can also press on the map.</p>
        </section>

        {/* The order of the Tab key is the order on the screen. With their keys, both parts move and stay as they are. */}
        {isWide ? [list, mapPart] : [mapPart, list]}
      </div>
    </div>
  );
}

/** For screen readers. When a list for the same position is still there, only a slow answer is worth the words. */
function LoadingWords({ atOnce }: { atOnce: boolean }) {
  const [isSlow, setIsSlow] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setIsSlow(true), 1000);
    return () => clearTimeout(timer);
  }, []);
  return (atOnce || isSlow) && <p className="sr-only">Loading nearby places</p>;
}

function TypeFilter({ ticked, onTick }: { ticked: FacilityType[]; onTick: (type: FacilityType) => void }) {
  return (
    <fieldset className="mt-5 min-w-0">
      <legend className="font-semibold">Show only</legend>
      <p className="text-sm">
        With nothing ticked, the list has every type except transport stops. The signs are the same as on the map.
      </p>
      {/* Two columns, or one when the text is large. */}
      <div className="mt-2 grid grid-cols-[repeat(auto-fit,minmax(min(100%,8.5rem),1fr))] gap-2 sm:grid-cols-[repeat(auto-fit,minmax(min(100%,12rem),1fr))]">
        {FACILITY_TYPE_KEYS.map((type) => (
          <label
            key={type}
            className="flex min-h-12 cursor-pointer flex-wrap items-center gap-2 rounded-control border border-rose bg-white p-1.5 text-sm font-semibold text-plum has-checked:border-plum has-checked:bg-blush"
          >
            <input
              type="checkbox"
              checked={ticked.includes(type)}
              onChange={() => onTick(type)}
              className="size-5 shrink-0 scroll-mb-12 cursor-pointer accent-berry-strong"
            />
            <FacilitySign type={type} />
            <span className="min-w-min flex-1 basis-0">{FACILITY_TYPES[type].label}</span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}

/** The closest zoom that shows the whole circle. Below the smallest zoom of the map, no zoom does. */
function zoomOfCircle(map: LeafletMap, { lat }: Point, radius: number): number {
  const { x, y } = map.getSize();
  const metresPerPixel = 156_543 * Math.cos((lat * Math.PI) / 180); // at zoom 0, and half as many at each next zoom
  return Math.floor(Math.log2((metresPerPixel * Math.min(x, y)) / (2 * radius)));
}

const labelsOf = (types: FacilityType[]) => types.map((type) => FACILITY_TYPES[type].label).join(", ");

const countOf = ({ length }: Facility[]) => (length === 1 ? "1 place" : `${length} places`);

/** For a full list. A wider search would find the same places. */
function howToSeeMore({ length }: FacilityType[], within: string): string {
  if (length === 1) return `There are more places of this type ${within}. Choose another position to see the ones around it.`;
  return `There are more places ${within}. Tick ${length ? "fewer types" : "a type"} to see them.`;
}

const WIDE = "(min-width: 64rem)"; // `lg` in Tailwind: the map is beside the list

function useIsWide(): boolean {
  return useSyncExternalStore(
    (onChange) => {
      const query = window.matchMedia?.(WIDE);
      query?.addEventListener("change", onChange);
      return () => query?.removeEventListener("change", onChange);
    },
    () => window.matchMedia?.(WIDE).matches ?? true,
  );
}

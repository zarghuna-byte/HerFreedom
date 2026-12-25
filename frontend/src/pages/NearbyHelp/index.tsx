import { useQuery } from "@tanstack/react-query";
import type { Map as LeafletMap } from "leaflet";
import { lazy, useRef, useState } from "react";
import { flushSync } from "react-dom";

import { Button } from "../../components/common/Button";
import { EmptyState } from "../../components/common/EmptyState";
import { ErrorState } from "../../components/common/ErrorState";
import { EvidenceDetails } from "../../components/common/EvidenceBadge";
import { Icon } from "../../components/common/Icon";
import { Skeleton } from "../../components/common/Skeleton";
import { FACILITY_TYPE_KEYS, FACILITY_TYPES, FacilitySign, type FacilityType } from "../../components/maps/facility-types";
import { MapSlot } from "../../components/maps/MapSlot";
import { PlaceSearch } from "../../components/maps/PlaceSearch";
import { type LocationStatus, useLocation } from "../../hooks/useLocation";
import { api, type ApiError } from "../../services/api";
import type { Point } from "../../services/area";
import { distance, type Facility, FacilityCard, facilityHeadingId } from "./FacilityCard";

const NearbyMap = lazy(() => import("./NearbyMap"));

/** Each radius in metres with the zoom of the map that shows it. */
const RADII = [
  { metres: 2_000, zoom: 13 },
  { metres: 5_000, zoom: 12 },
  { metres: 10_000, zoom: 11 },
];
const LIMIT = 30; // the API sends no more than this when the request does not say

const LOCATION_TEXT: Record<Exclude<LocationStatus, "ok">, string> = {
  idle: "SheRoute asks for your position only when you press this button. It is used for this list and not saved.",
  asking: "Your browser may ask for your permission. You can also search for a place or press on the map.",
  denied:
    "Your browser does not share your position with SheRoute. Search for a place or press on the map instead. " +
    "To use your position, allow it in the settings of your browser and press the button again.",
  unavailable:
    "Your position could not be found. Search for a place or press on the map instead, or press the button to try again.",
  outside_area:
    "You seem to be outside Peshawar, and SheRoute only has information for Peshawar. Your position was not kept. " +
    "Search for a place or press on the map instead.",
};

type Position = {
  point: Point;
  /** The name of its pin. */
  label: string;
  /** The name inside a sentence. */
  name: string;
};

export default function NearbyHelp() {
  // What she typed, chose and moved to lives here and in the parts that stay on the screen. None of it comes from
  // a query, so it is still there after her session ends or the data loads again.
  const location = useLocation();
  const [picked, setPicked] = useState<Position | null>(null);
  const [usesLocation, setUsesLocation] = useState(false);
  const [ticked, setTicked] = useState<FacilityType[]>([]);
  const [step, setStep] = useState(0);
  const [selected, setSelected] = useState<Facility | null>(null);
  const map = useRef<LeafletMap>(null);
  const mapSection = useRef<HTMLElement>(null);
  const listHeading = useRef<HTMLHeadingElement>(null);

  // The last thing she did counts. So a late answer of the browser does not replace a place that she chose meanwhile.
  const position: Position | null =
    usesLocation && location.point
      ? { point: location.point, label: "Your position", name: "your position" }
      : picked;
  const radius = RADII[step]!;
  const wider = RADII[step + 1];

  const nearby = useQuery<Facility[], ApiError>({
    queryKey: ["nearby", position?.point, ticked, radius.metres],
    queryFn: ({ signal }) => api.get(`/api/facilities/nearby?${nearbyQuery(position!.point, ticked, radius.metres)}`, { signal }),
    enabled: position !== null,
    staleTime: Infinity, // her position is not sent again each time she comes back to this tab
    gcTime: 0, // and it is forgotten when she leaves the page
    meta: { public: true },
  });
  const facilities = position ? nearby.data : undefined;
  // The list can change after she marked an entry. While a new list loads, her entry stays on the map.
  const marked = !facilities || facilities.some(({ id }) => id === selected?.id) ? selected : null;

  function choosePosition(next: Position) {
    setPicked(next);
    setUsesLocation(false);
    setSelected(null);
  }

  function askForLocation() {
    setUsesLocation(true);
    setSelected(null);
    location.request();
  }

  function tick(type: FacilityType) {
    // Always in the order of the list, so the same choice is the same question.
    setTicked(FACILITY_TYPE_KEYS.filter((key) => (key === type ? !ticked.includes(key) : ticked.includes(key))));
    setSelected(null);
  }

  function showOnMap(facility: Facility) {
    // Drawn at once, because the line about it makes this section taller. A later change would move the map away.
    flushSync(() => setSelected(facility));
    map.current?.panInside([facility.lat, facility.lon], { padding: [60, 60] });
    mapSection.current!.scrollIntoView({ block: "nearest" });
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

  return (
    <div className="space-y-6">
      <h1 className="text-3xl">Nearby Help</h1>

      <p className="flex gap-3 rounded-card bg-red-soft p-4 font-semibold text-red">
        <Icon name="phone" className="mt-0.5" />
        In danger now? Press the red Emergency button at the bottom left of the screen. It shows numbers to call.
      </p>

      {/* The list is before the map in the page, for screen readers and the Tab key. A phone shows the map first. */}
      <div className="grid gap-6 lg:grid-cols-2 lg:grid-rows-[auto_1fr] lg:gap-8">
        <section aria-labelledby="position-heading">
          <h2 id="position-heading" className="text-xl">
            Choose a position
          </h2>
          <div className="mt-3 flex flex-wrap gap-2">
            <Button onClick={askForLocation}>
              <Icon name="locate" />
              Use my location
            </Button>
            {!!facilities?.length && (
              <Button variant="secondary" className="lg:hidden" onClick={() => listHeading.current!.focus()}>
                Go to the list
              </Button>
            )}
          </div>
          <LocationMessage status={usesLocation ? location.status : "idle"} accuracy={location.accuracy} />
          <div className="mt-4">
            <PlaceSearch
              label="Or search for a place in Peshawar"
              nearHint="This search finds places by name. To see what is close to you, choose a position first. Then use “Show only” to choose a type."
              onSelect={({ lat, lon, name, name_en }) => {
                const label = name_en ?? name;
                choosePosition({ point: { lat, lon }, label, name: label });
              }}
            />
          </div>
          <p className="mt-3 text-sm">You can also press on the map.</p>
        </section>

        <section aria-labelledby="list-heading" className="order-last lg:order-none lg:col-start-1">
          <h2 id="list-heading" ref={listHeading} tabIndex={-1} className="scroll-mt-6 text-xl">
            Listed places
          </h2>
          <p className="mt-3 rounded-control bg-amber-soft px-4 py-3 font-semibold text-amber">
            A listed place is not a confirmed refuge. Call ahead when you can.
          </p>
          <p className="mt-2 text-sm">
            Not every hospital or clinic has emergency care. Distances are in a straight line, not along the streets.
          </p>
          <TypeFilter ticked={ticked} onTick={tick} />

          <div role="status" className="mt-5">
            {position &&
              facilities &&
              (facilities.length > 0 ? (
                <p className="font-semibold">
                  {countOf(facilities)} within {distance(radius.metres)} of <span dir="auto">{position.name}</span>,
                  closest first
                </p>
              ) : (
                <EmptyState title={`Nothing is on the map within ${distance(radius.metres)}`} action={lookWider}>
                  The map is not complete, so there can still be places that it does not show.
                </EmptyState>
              ))}
          </div>
          <div className="mt-3 space-y-4">
            {!position ? (
              <p>Choose a position first. Then the closest places are listed here.</p>
            ) : nearby.error ? (
              <ErrorState
                message={nearby.error.message}
                onRetry={nearby.error.status === 422 ? undefined : () => void nearby.refetch()}
              />
            ) : !facilities ? (
              <Skeleton label="Loading nearby places" lines={6} />
            ) : facilities.length > 0 && (
              <>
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
                {lookWider}
                <EvidenceDetails evidence={facilities[0]!.evidence} />
              </>
            )}
          </div>
        </section>

        <section
          ref={mapSection}
          aria-labelledby="map-heading"
          className="scroll-mt-4 lg:sticky lg:top-6 lg:col-start-2 lg:row-span-2 lg:row-start-1 lg:self-start"
        >
          <h2 id="map-heading" className="mb-3 text-xl">
            Map
          </h2>
          <MapSlot>
            <NearbyMap
              ref={map}
              position={position}
              zoom={radius.zoom}
              facilities={facilities ?? (marked ? [marked] : [])}
              selectedId={marked?.id ?? null}
              onPick={(point) =>
                choosePosition({ point, label: "The point you pressed", name: "the point you pressed" })
              }
              onSelect={setSelected}
            />
          </MapSlot>
          <div className="mt-2 flex flex-wrap items-center gap-x-3">
            <p role="status">
              {marked && (
                <>
                  Marked on the map: <strong dir="auto">{marked.label}</strong>
                </>
              )}
            </p>
            {marked && facilities && (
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
      </div>
    </div>
  );
}

function LocationMessage({ status, accuracy }: { status: LocationStatus; accuracy: number | null }) {
  const failed = status === "denied" || status === "unavailable" || status === "outside_area";
  return (
    <div role="status" className="mt-2 text-sm">
      {status !== "ok" ? (
        <p className={failed ? "rounded-control bg-amber-soft px-4 py-3 text-amber" : ""}>{LOCATION_TEXT[status]}</p>
      ) : accuracy !== null && accuracy > 500 ? (
        <p className="rounded-control bg-amber-soft px-4 py-3 text-amber">
          Your device knows your position only to about {distance(accuracy)}. Check the pin on the map.
        </p>
      ) : (
        <p>Your position was found. It is not saved.</p>
      )}
    </div>
  );
}

function TypeFilter({ ticked, onTick }: { ticked: FacilityType[]; onTick: (type: FacilityType) => void }) {
  return (
    <fieldset className="mt-5">
      <legend className="font-semibold">Show only</legend>
      <p className="text-sm">With nothing ticked, the list has every type. The signs are the same as on the map.</p>
      <div className="mt-2 grid grid-cols-2 gap-2">
        {FACILITY_TYPE_KEYS.map((type) => (
          <label
            key={type}
            className="flex min-h-12 cursor-pointer items-center gap-2 rounded-control border border-rose bg-white p-1.5 text-sm font-semibold text-plum has-checked:border-plum has-checked:bg-blush"
          >
            <input
              type="checkbox"
              checked={ticked.includes(type)}
              onChange={() => onTick(type)}
              className="size-5 shrink-0 cursor-pointer accent-berry-strong"
            />
            <FacilitySign type={type} />
            {FACILITY_TYPES[type].label}
          </label>
        ))}
      </div>
    </fieldset>
  );
}

function nearbyQuery({ lat, lon }: Point, types: FacilityType[], radius: number): URLSearchParams {
  const query = new URLSearchParams({ lat: String(lat), lon: String(lon), radius_m: String(radius) });
  for (const type of types) query.append("types", type);
  return query;
}

function countOf({ length }: Facility[]): string {
  if (length === LIMIT) return `The ${LIMIT} closest places`;
  return length === 1 ? "1 place" : `${length} places`;
}

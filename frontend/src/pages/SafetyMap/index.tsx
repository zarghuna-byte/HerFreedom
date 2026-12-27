import { useQuery, type UseQueryResult } from "@tanstack/react-query";
import type { Map as LeafletMap } from "leaflet";
import { type ComponentProps, useEffect, useMemo, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { Link } from "react-router";

import { Button } from "../../components/common/Button";
import { ErrorState } from "../../components/common/ErrorState";
import { timeOfCheck } from "../../components/common/LastCheck";
import { LoadingTheNewest, NewestHaveLoaded } from "../../components/common/NotTheNewest";
import { AreaSummary } from "../../components/maps/AreaSummary";
import { ChosenOnMap } from "../../components/maps/ChosenOnMap";
import type { PublicPlace, Selected } from "../../components/maps/details";
import { FACILITY_TYPE_KEYS, facilityLegend, type FacilityType } from "../../components/maps/facility-types";
import { AREA_LEGEND, GROUP_LEGEND, SQUARE_LEGEND, streetLegend } from "../../components/maps/layer-signs";
import { Legend } from "../../components/maps/Legend";
import { facilitiesQuery, hotspotsQuery, incidentsQuery } from "../../components/maps/map-queries";
import { asOfNow, PATTERN_NOTE, squaresOf } from "../../components/maps/map-words";
import { lazyMap, MapSlot } from "../../components/maps/MapSlot";
import { PlaceSearch } from "../../components/maps/PlaceSearch";
import { roomForSign } from "../../components/maps/room";
import { forOnePerson } from "../../hooks/forOnePerson";
import { api, type ApiError } from "../../services/api";
import type { components } from "../../services/api-types";
import type { Point } from "../../services/area";
import { type Filters, NO_FILTERS, reportsQuery } from "./filters";
import { GroupsInList, PlacesInList, ReportsInList, type ShowOnMap, StreetsInList } from "./LayerList";
import { ReportFilters } from "./ReportFilters";

const CityMap = lazyMap(() => import("../../components/maps/CityMap"));

type Schemas = components["schemas"];

const NO_PLACES: PublicPlace[] = []; // always the same one, so that nothing is drawn again because of it
const WAIT_FOR_GROUPS_MS = 3_000;

// On a laptop, a short answer to a press fits on the screen under the map.
const MAP_HEIGHT = "h-[clamp(14rem,50dvh,24rem)] lg:h-[clamp(14rem,calc(100dvh-29.5rem),34rem)]";

type Place = {
  point: Point;
  /** The name of its pin. */
  label: string;
  /** The name inside a sentence. */
  name: string;
  /** What the search field shows for it. A place that she did not search for has none. */
  searched?: string;
};

export default forOnePerson(SafetyMap);

function SafetyMap() {
  // What she typed, chose and moved to lives here and in the parts that stay on the screen. None of it comes from
  // a query, so it is still there after her session ends or the data loads again.
  const [filters, setFilters] = useState(NO_FILTERS);
  const [shown, setShown] = useState({ reports: true, groups: true, walkways: false, lighting: false });
  // More than half of all places are transport stops, and they would hide the others.
  const [ticked, setTicked] = useState<FacilityType[]>(FACILITY_TYPE_KEYS.filter((type) => type !== "transport"));
  const [selected, setSelected] = useState<Selected | null>(null);
  const [place, setPlace] = useState<Place | null>(null);
  const [center, setCenter] = useState<Point>(); // changes only for a place that can be out of view
  const [map, setMap] = useState<LeafletMap | null>(null); // null until the file of the map is here
  const placeHeading = useRef<HTMLHeadingElement>(null);
  const summaryHeading = useRef<HTMLHeadingElement>(null);
  const listHeading = useRef<HTMLHeadingElement>(null);

  const filterQuery = reportsQuery(filters);
  const incidents = useQuery(incidentsQuery(filterQuery));
  const hotspots = useQuery({ ...hotspotsQuery(filterQuery), enabled: shown.groups });
  const places = useQuery(facilitiesQuery);
  const streets = useQuery<Schemas["MapLayers"], ApiError>({
    queryKey: ["map-layers"],
    queryFn: ({ signal }) => api.get("/api/map/layers", { signal, isLarge: true }),
    enabled: shown.walkways || shown.lighting,
    staleTime: Infinity,
    meta: { public: true },
  });

  const squares = useMemo(() => (incidents.data ? squaresOf(incidents.data.reports) : []), [incidents.data]);
  const allFacilities = places.data?.facilities ?? NO_PLACES;
  const tickedPlaces = useMemo(
    () => allFacilities.filter(({ type }) => ticked.includes(type)),
    [allFacilities, ticked],
  );
  const groups = (shown.groups && hotspots.data?.clusters) || [];
  const features = streets.data?.features ?? [];
  const chosen = selected && asOfNow(selected, squares, groups);

  const layersOn = [
    { name: "reports", isOn: shown.reports, query: incidents },
    { name: "groups of reports", isOn: shown.groups, query: hotspots },
    { name: "public places", isOn: ticked.length > 0, query: places },
    { name: "walkways", isOn: shown.walkways, query: streets },
    { name: "lighting", isOn: shown.lighting, query: streets },
  ].filter(({ isOn }) => isOn);
  const notOnMap = layersOn.filter(({ query }) => query.data === undefined);
  const loading = notOnMap.filter(({ query }) => !query.isError).map(({ name }) => name);
  const missing = notOnMap.filter(({ query }) => query.isError).map(({ name }) => name);
  // They loaded before, and the last try to load them again failed.
  const old = layersOn.filter(({ query }) => query.data !== undefined && query.isError);
  const isLoadingAgain = old.some(({ query }) => query.isFetching);
  // One lost connection fails both. She reads it once, at the top of the page, after both have an answer. The groups
  // can take much longer than the reports, and she does not wait for them that long.
  const counted = layersOn.filter(({ query }) => query === incidents || query === hotspots);
  const failedAt = incidents.errorUpdatedAt;
  const [toldAt, setToldAt] = useState(0);
  useEffect(() => {
    if (failedAt === 0) return;
    const timer = setTimeout(() => setToldAt(failedAt), WAIT_FOR_GROUPS_MS);
    return () => clearTimeout(timer);
  }, [failedAt]);
  const isWaiting = incidents.isFetching || (toldAt !== failedAt && counted.some(({ query }) => query.isFetching));
  const reportsAsOf =
    old.some(({ name }) => name === "reports") &&
    `The map and the list show what they had at ${timeOfCheck(incidents.dataUpdatedAt)}.`;

  // What she chose can be gone after each of these three.
  function changeFilters(next: Filters) {
    setFilters(next);
    setSelected(null);
  }

  function show(layer: keyof typeof shown) {
    return (isShown: boolean) => {
      setShown({ ...shown, [layer]: isShown });
      setSelected(null);
    };
  }

  function tick(type: FacilityType) {
    setTicked(FACILITY_TYPE_KEYS.filter((key) => (key === type ? !ticked.includes(key) : ticked.includes(key))));
    setSelected(null);
  }

  function choosePlace(next: Place) {
    setPlace(next);
    setSelected(null);
  }

  function removePlace() {
    setPlace(null);
    placeHeading.current!.focus(); // the button goes away
  }

  const onShow = useMemo<ShowOnMap>(
    () =>
      map &&
      ((next) => {
        // Drawn at once, because the lines about it make the page longer. A later change would move the map away.
        flushSync(() => setSelected(next));
        const { lat, lon } = pointOf(next);
        if (next.kind === "street") map.setView([lat, lon], 17); // a short street cannot be seen from further away
        else map.panInside([lat, lon], roomForSign());
        map.getContainer().scrollIntoView({ block: "nearest" });
      }),
    [map],
  );

  return (
    // With large text on a small phone, a long word breaks instead of making the page wider than the screen.
    <div className="space-y-6 wrap-anywhere">
      <h1 className="text-3xl">Safety Map</h1>
      <p className="max-w-prose">
        This map shows Peshawar community reports and OpenStreetMap features. UK STATS19 collision clusters are kept
        separate. <Link to="/app/risk#leeds" className="font-semibold text-plum underline underline-offset-4">Explore the UK historical collision map</Link>.
      </p>

      <div className="space-y-2">
        {/* It has room for its longest words at each width, so that the map does not move when they change. */}
        <div className="flex min-h-44 flex-col justify-center rounded-card bg-amber-soft p-4 text-amber min-[22rem]:min-h-38 min-[24rem]:min-h-32 sm:min-h-26 lg:min-h-20">
          <p role="status" className="font-semibold">
            {!shown.reports
              ? "You turned the reports off, so the map does not show them."
              : !reportsAsOf && incidents.data?.plain}
          </p>
          {/* No `role="status"`: she knows these words, and what failed has its own message. */}
          {reportsAsOf && !incidents.isFetching && <p className="font-semibold">{incidents.data?.plain}</p>}
          {/* No `role="status"`: the line above the map already tells a screen reader. */}
          {loading.includes("reports") && (
            <p className="font-semibold">The reports are loading. The map does not show them yet.</p>
          )}
          {missing.includes("reports") && isWaiting && (
            <p className="font-semibold">The reports did not load. The map does not show them.</p>
          )}
          {reportsAsOf && incidents.isFetching && (
            <p className="font-semibold">{`Loading the newest reports. ${reportsAsOf}`}</p>
          )}
          <p>An empty part of the map does not mean lower risk. Many events are never reported.</p>
        </div>
        {shown.reports && incidents.isError && !isWaiting && (
          <DidNotLoad layers={counted.filter(({ query }) => query.isError)} />
        )}
      </div>

      <div className="grid grid-cols-1 gap-8 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)] lg:items-start">
        <section
          aria-labelledby="map-heading"
          className="[&_.leaflet-container]:scroll-mt-4 lg:sticky lg:top-5 lg:-m-1 lg:max-h-[calc(100dvh-2.5rem)] lg:overflow-y-auto lg:p-1"
        >
          <div className="mb-3 flex flex-wrap items-center justify-between gap-x-4">
            <h2 id="map-heading" className="text-xl">
              Map
            </h2>
            <Button variant="quiet" className="-mx-4 lg:hidden" onClick={() => listHeading.current!.focus()}>
              Go to the lists
            </Button>
          </div>
          {/* Room for the longest words here too. Next to the words about groups, the first two lines are short. */}
          <div
            className={`mb-2 flex min-h-46 flex-col justify-center rounded-control px-3 py-2 min-[22.5rem]:min-h-40 sm:min-h-28 lg:min-h-34 xl:min-h-28 ${
              notOnMap.length + old.length > 0 ? "bg-amber-soft text-amber" : "bg-blush"
            }`}
          >
            {/* No `role="status"` for what failed: the message with "Try again" already tells a screen reader. */}
            {missing.length > 0 && (
              <p>
                {`${groups.length > 0 ? "Did not load" : "Not on the map, because it did not load"}: ${missing.join(", ")}.`}
              </p>
            )}
            {old.length > 0 && !isLoadingAgain && (
              <p>{`Not the newest: ${old.map(({ name }) => name).join(", ")}.`}</p>
            )}
            <div role="status">
              {loading.length > 0 && (
                <p>{`Still loading: ${loading.join(", ")}.${groups.length > 0 ? "" : " Not on the map yet."}`}</p>
              )}
              <LoadingTheNewest parts={layersOn} />
              {!shown.groups ? (
                <p>You turned the groups of reports off, so the map does not show them.</p>
              ) : groups.length > 0 ? (
                <p>
                  {groups.length === 1 ? "1 group of reports is" : `${groups.length} groups of reports are`}{" "}
                  {map ? (
                    <>
                      on the map, marked with a letter. {groups.length === 1 ? "It" : "They"} can be outside the part
                      you see. “Show on the map” in the list takes you there.
                    </>
                  ) : (
                    "in the list."
                  )}{" "}
                  <strong>{PATTERN_NOTE}</strong>
                </p>
              ) : hotspots.data ? (
                <p>The map shows no group of reports. The list says why.</p>
              ) : null}
            </div>
          </div>
          {/* The line at the top tells it for the reports. The key: groups from memory for other filters are not the
              newest, after groups that did not load. */}
          <NewestHaveLoaded key={filterQuery} parts={layersOn.filter(({ name }) => name !== "reports")} />
          <MapSlot className={MAP_HEIGHT}>
            <CityMap
              ref={setMap}
              label="Safety map of Peshawar"
              picturesFailedHint="The marks on the map and the lists still work."
              className={MAP_HEIGHT}
              squares={shown.reports ? squares : []}
              groups={groups}
              facilities={tickedPlaces}
              walkways={shown.walkways ? features : []}
              lighting={shown.lighting ? features : []}
              landmarks={allFacilities}
              selected={chosen}
              place={place}
              center={center}
              onSelect={setSelected}
              onPick={(point) =>
                choosePlace({ point, label: "The point you pressed", name: "the point you pressed" })
              }
              answer={
                <ChosenOnMap
                  selected={selected}
                  chosen={chosen}
                  isFiltered={filterQuery !== ""}
                  place={place}
                  facilities={allFacilities}
                  onGoToSummary={() => summaryHeading.current!.focus()}
                />
              }
            />
          </MapSlot>
          <div className="mt-3">
            <Legend
              items={[
                ...(shown.reports ? [SQUARE_LEGEND] : []),
                ...(groups.length > 0 ? [GROUP_LEGEND] : []),
                ...facilityLegend(ticked),
                ...(shown.walkways && streets.data ? streetLegend("walkway") : []),
                ...(shown.lighting && streets.data ? streetLegend("lit") : []),
                ...(place ? [AREA_LEGEND] : []),
              ]}
            />
            <p className="mt-2 text-sm empty:hidden">{leftOut(ticked)}</p>
          </div>
        </section>

        <div className="space-y-8">
          <section aria-labelledby="place-heading">
            <h2 id="place-heading" ref={placeHeading} tabIndex={-1} className="scroll-mt-6 text-xl">
              Look at one place
            </h2>
            <p className="mt-1 mb-3 text-sm">
              Read what the data says about the area around it. SheRoute uses the place for this answer only and does
              not save it.
            </p>
            <SearchField
              place={place}
              onSelect={({ lat, lon, name, name_en }) => {
                const label = name_en ?? name;
                choosePlace({ point: { lat, lon }, label, name: label, searched: label });
                setCenter({ lat, lon });
                map?.setView([lat, lon]); // also when she moved the map away from the same place
              }}
            />
            {/* Its place stays free, so nothing moves when the map arrives. */}
            <div className="mt-3" style={{ visibility: map ? "visible" : "hidden" }}>
              <p className="text-sm">Or press on the map. Without a mouse, move the map and then use this button.</p>
              <Button
                variant="secondary"
                className="mt-2"
                onClick={() => {
                  const { lat, lng } = map!.getCenter();
                  const point = { lat: aboutOneMetre(lat), lon: aboutOneMetre(lng) };
                  choosePlace({ point, label: "The middle of the map", name: "the middle of the map" });
                }}
              >
                Use the middle of the map
              </Button>
            </div>
            {place && (
              <div className="mt-5">
                <AreaSummary
                  point={place.point}
                  name={place.name}
                  headingRef={summaryHeading}
                  note={filterQuery && "The filters do not change this summary. It counts all public reports."}
                />
                <Button variant="secondary" className="mt-4" onClick={removePlace}>
                  Remove this place
                </Button>
              </div>
            )}
          </section>

          <ReportFilters filters={filters} onChange={changeFilters} />

          <section aria-labelledby="list-heading" className="space-y-5">
            <div>
              <h2 id="list-heading" ref={listHeading} tabIndex={-1} className="scroll-mt-6 text-xl">
                Layers and lists
              </h2>
              <p className="mt-1 text-sm">What you turn on here is on the map and in these lists.</p>
            </div>
            <ReportsInList
              query={incidents}
              squares={squares}
              facilities={allFacilities}
              shown={shown.reports}
              onChange={show("reports")}
              onShow={onShow}
            />
            <GroupsInList
              query={hotspots}
              toldAbove={shown.reports && (incidents.isFetching || incidents.isError)}
              facilities={allFacilities}
              shown={shown.groups}
              onChange={show("groups")}
              onShow={onShow}
            />
            <PlacesInList query={places} ticked={ticked} onTick={tick} onShow={onShow} />
            <StreetsInList
              topic="walkway"
              query={streets}
              facilities={allFacilities}
              shown={shown.walkways}
              onChange={show("walkways")}
              onShow={onShow}
            />
            <StreetsInList
              topic="lit"
              query={streets}
              facilities={allFacilities}
              shown={shown.lighting}
              onChange={show("lighting")}
              onShow={onShow}
            />
          </section>
        </div>
      </div>
    </div>
  );
}

type DidNotLoadProps = { layers: { name: string; query: UseQueryResult<unknown, ApiError> }[] };

/** One message for all layers that failed, with each reason once. One press asks for all of them. */
function DidNotLoad({ layers }: DidNotLoadProps) {
  const names = (some: typeof layers) => listed.format(some.map(({ name }) => name));
  const old = layers.filter(({ query }) => query.data !== undefined);
  const missing = layers.filter(({ query }) => query.data === undefined);
  const time = () => timeOfCheck(Math.min(...old.map(({ query }) => query.dataUpdatedAt)));
  const reasons = new Set(layers.map(({ query }) => query.error!.message));
  let title = `The ${names(layers)} did not load`;
  let asOf = "";
  if (old.length > 0 && missing.length > 0) {
    // Only one of them has something to show, so the time belongs to that one.
    title = `The ${names(missing)} did not load, and neither did the newest ${names(old)}`;
    asOf = `The map and the list show the ${names(old)} that they had at ${time()}.`;
  } else if (old.length > 0) {
    title = `The newest ${names(old)} did not load`;
    asOf = `The map and the ${old.length === 1 ? "list" : "lists"} show what they had at ${time()}.`;
  }
  return (
    <ErrorState
      // A new element, or a screen reader would not tell a second failure.
      key={layers.reduce((sum, { query }) => sum + query.errorUpdateCount, 0)}
      title={title}
      message={[asOf, ...reasons].filter(Boolean).join(" ")}
      onRetry={() => layers.forEach(({ query }) => void query.refetch())}
    />
  );
}

type SearchFieldProps = { place: Place | null; onSelect: ComponentProps<typeof PlaceSearch>["onSelect"] };

/** The text is kept here and not in the page, so that a letter does not draw the map and all lists again. */
function SearchField({ place, onSelect }: SearchFieldProps) {
  const [text, setText] = useState("");
  const [lastPlace, setLastPlace] = useState(place);
  if (place !== lastPlace) {
    setLastPlace(place);
    setText(place?.searched ?? ""); // the name of an earlier place does not belong to this one
  }
  return <PlaceSearch label="Search for a place in Peshawar" text={text} onTextChange={setText} onSelect={onSelect} />;
}

const MANY: Record<FacilityType, string> = {
  hospital: "hospitals",
  clinic: "clinics",
  pharmacy: "pharmacies",
  police: "police stations",
  fire_station: "fire stations",
  transport: "transport stops",
};
const listed = new Intl.ListFormat("en-GB"); // "hospitals, clinics and police stations"

/** Which places the map does not show, or she would take an empty part of it for a part without them. */
function leftOut(ticked: FacilityType[]): string {
  const off = FACILITY_TYPE_KEYS.filter((type) => !ticked.includes(type)).map((type) => MANY[type]);
  if (off.length === 0) return "";
  const names = ticked.length === 0 ? "public places" : listed.format(off);
  return `${names.charAt(0).toUpperCase()}${names.slice(1)} are not shown. Turn them on in the list.`;
}

function pointOf(selected: Selected): Point {
  switch (selected.kind) {
    case "square":
      return selected.square.cell;
    case "group":
      return selected.group.centre;
    case "facility":
      return selected.facility;
    case "street":
      return selected.street.point;
  }
}

const aboutOneMetre = (degrees: number) => Math.round(degrees * 1e5) / 1e5;

import { useQuery } from "@tanstack/react-query";
import type { Map as LeafletMap } from "leaflet";
import { useMemo, useRef, useState } from "react";
import { Link } from "react-router";

import { Button, buttonClass } from "../../components/common/Button";
import { TryAgain } from "../../components/common/ErrorState";
import { LoadingTheNewest, NewestHaveLoaded, NotTheNewest } from "../../components/common/NotTheNewest";
import { AreaSummary } from "../../components/maps/AreaSummary";
import { ChosenOnMap } from "../../components/maps/ChosenOnMap";
import type { PublicPlace, Selected } from "../../components/maps/details";
import { AREA_LEGEND, GROUP_LEGEND, SQUARE_LEGEND } from "../../components/maps/layer-signs";
import { Legend } from "../../components/maps/Legend";
import { facilitiesQuery, hotspotsQuery, incidentsQuery } from "../../components/maps/map-queries";
import { asOfNow, PATTERN_NOTE, squaresOf } from "../../components/maps/map-words";
import { lazyMap } from "../../components/maps/MapSlot";
import { NearMapSlot } from "../../components/maps/NearMapSlot";
import { forOnePerson } from "../../hooks/forOnePerson";
import type { Point } from "../../services/area";

const CityMap = lazyMap(() => import("../../components/maps/CityMap"));

const MAP_HEIGHT = "h-[clamp(14rem,45dvh,24rem)]";
const NOTHING: never[] = []; // always the same one, so that nothing is drawn again because of it

type Place = { point: Point; label: string; name: string };

/**
 * All public reports on a map, with a summary for one place. The filters, the lists and the search are elsewhere.
 * `showNote` is for as long as the page has no numbers, which have the note about the groups under them.
 */
export const CityMapSection = forOnePerson(MapSection);

function MapSection({ showNote }: { showNote: boolean }) {
  const [selected, setSelected] = useState<Selected | null>(null);
  const [place, setPlace] = useState<Place | null>(null);
  const [map, setMap] = useState<LeafletMap | null>(null); // null until the file of the map is here
  const placeHeading = useRef<HTMLHeadingElement>(null);
  const summaryHeading = useRef<HTMLHeadingElement>(null);

  const incidents = useQuery(incidentsQuery());
  const hotspots = useQuery(hotspotsQuery());
  const places = useQuery(facilitiesQuery); // not on this map, but they say where a square or a group is
  const squares = useMemo(() => (incidents.data ? squaresOf(incidents.data.reports) : NOTHING), [incidents.data]);
  const facilities: PublicPlace[] = places.data?.facilities ?? NOTHING;
  const groups = hotspots.data?.clusters ?? NOTHING;
  const chosen = selected && asOfNow(selected, squares, groups);

  const layers = [
    { name: "reports", query: incidents },
    { name: "groups of reports", query: hotspots },
  ];
  const notOnMap = layers.filter(({ query }) => query.data === undefined);
  const loading = notOnMap.filter(({ query }) => !query.isError).map(({ name }) => name);
  const failed = notOnMap.filter(({ query }) => query.isError);

  function loadAgain() {
    for (const query of [incidents, hotspots, places]) if (query.isError) void query.refetch();
  }

  function choosePlace(next: Place) {
    setPlace(next);
    setSelected(null);
  }

  function removePlace() {
    setPlace(null);
    placeHeading.current!.focus(); // the button goes away
  }

  return (
    <section aria-labelledby="map-heading">
      <h2 id="map-heading" className="text-2xl">
        Map
      </h2>
      <div className={`mt-4 rounded-card p-4 ${notOnMap.length > 0 ? "bg-amber-soft text-amber" : "bg-blush"}`}>
        {/* Two of them, so that a screen reader does not say the number again when the groups arrive. */}
        <p role="status" className="mb-1 min-h-6 font-semibold">
          {incidents.data?.plain}
        </p>
        <div role="status" className="flex min-h-12 flex-col gap-1 @2xl:min-h-6">
          {loading.length > 0 && <p>{`Still loading: ${loading.join(", ")}. Not on the map yet.`}</p>}
          {failed.length > 0 && (
            <>
              <p>{`Not on the map, because it did not load: ${failed.map(({ name }) => name).join(", ")}.`}</p>
              <p>{failed[0]!.query.error!.message}</p>
            </>
          )}
          <LoadingTheNewest parts={layers} />
          {groups.length > 0 ? (
            <p>
              {groups.length === 1 ? "1 group of reports." : `${groups.length} groups of reports.`}{" "}
              <strong>{PATTERN_NOTE}</strong>
            </p>
          ) : (
            hotspots.data && <p>{hotspots.data.reason}</p>
          )}
        </div>
        <NewestHaveLoaded parts={layers} />
        {/* Not among the words above, or a screen reader would say them again when the map arrives. */}
        {groups.length > 0 && (
          <p className="mt-1">
            {map ? "On the map, each group has a letter." : "They are in the lists of the Safety Map."}
          </p>
        )}
        {showNote && hotspots.data && <p className="mt-1">{hotspots.data.evidence.note}</p>}
        {failed.length > 0 && <TryAgain className="my-2" onClick={loadAgain} />}
        {/* Without any report, the words of the API say it. */}
        {incidents.data?.reports.length !== 0 && (
          <p className="mt-1">An empty part of the map does not mean lower risk. Many events are never reported.</p>
        )}
      </div>
      <div className="mt-2 empty:hidden">
        <NotTheNewest parts={layers} where="The map" />
      </div>

      <div className="mt-4 grid gap-8 *:min-w-0 @4xl:grid-cols-5 @4xl:items-start">
        <div className="@4xl:col-span-3">
          <NearMapSlot className={MAP_HEIGHT}>
            <CityMap
              ref={setMap}
              label="Map of the public reports in Peshawar"
              picturesFailedHint="The marks on the map still work."
              className={MAP_HEIGHT}
              squares={squares}
              groups={groups}
              facilities={NOTHING}
              walkways={NOTHING}
              lighting={NOTHING}
              landmarks={facilities}
              selected={chosen}
              place={place}
              center={undefined}
              onSelect={setSelected}
              onPick={(point) =>
                choosePlace({ point, label: "The point you pressed", name: "the point you pressed" })
              }
              answer={
                <ChosenOnMap
                  selected={selected}
                  chosen={chosen}
                  place={place}
                  facilities={facilities}
                  onGoToSummary={() => summaryHeading.current!.focus()}
                />
              }
            />
          </NearMapSlot>
          <div className="mt-3">
            <Legend
              items={[
                SQUARE_LEGEND,
                ...(groups.length > 0 ? [GROUP_LEGEND] : []),
                ...(place ? [AREA_LEGEND] : []),
              ]}
            />
          </div>
        </div>

        <div className="@4xl:col-span-2">
          <h3 ref={placeHeading} tabIndex={-1} className="scroll-mt-6 text-xl">
            Look at one place
          </h3>
          <p className="mt-1 text-sm">
            Read what the data says about the area around it. SheRoute uses the place for this answer only and does not
            save it.
          </p>
          {/* Its place stays free, so nothing moves when the map arrives. */}
          <div className="mt-3" style={{ visibility: map ? "visible" : "hidden" }}>
            <p className="text-sm">Press on the map. Without a mouse, move the map and then use this button.</p>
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
              <AreaSummary point={place.point} name={place.name} headingRef={summaryHeading} />
              <Button variant="secondary" className="mt-4" onClick={removePlace}>
                Remove this place
              </Button>
            </div>
          )}
          <p className="mt-6 mb-3 text-sm">
            The Safety Map has more: a search for places, filters, walkways, lighting, and everything on the map as a
            list.
          </p>
          <Link to="/app/map" className={buttonClass("secondary")}>
            Open the Safety Map
          </Link>
        </div>
      </div>
    </section>
  );
}

const aboutOneMetre = (degrees: number) => Math.round(degrees * 1e5) / 1e5;

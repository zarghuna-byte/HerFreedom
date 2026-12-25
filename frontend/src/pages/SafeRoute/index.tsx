import type { Map as LeafletMap } from "leaflet";
import { type FormEvent, useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router";

import { Button } from "../../components/common/Button";
import { ErrorState } from "../../components/common/ErrorState";
import { Field } from "../../components/common/Field";
import { Icon } from "../../components/common/Icon";
import { FACILITY_TYPE_KEYS, facilityLegend } from "../../components/maps/facility-types";
import { Legend } from "../../components/maps/Legend";
import { LocationMessage } from "../../components/maps/LocationMessage";
import { lazyMap, MapSlot } from "../../components/maps/MapSlot";
import { PlaceSearch } from "../../components/maps/PlaceSearch";
import { type RouteId, routeLegend } from "../../components/maps/route-lines";
import { type Location, useLocation } from "../../hooks/useLocation";
import type { ApiError } from "../../services/api";
import { distance } from "../../services/area";
import { Results } from "./Results";
import {
  type End,
  END_LABELS,
  ENDS,
  EndSign,
  lightingOf,
  type Mode,
  type Option,
  type Preference,
  PREFERENCES,
  type Question,
  type Stop,
  streetName,
  walkwayOf,
} from "./trip";
import { useComparison } from "./useComparison";

const RouteMap = lazyMap(() => import("./RouteMap"));

const MAP_HEIGHT = "h-64 sm:h-80 lg:h-[clamp(14rem,calc(100dvh-30rem),32rem)]";

const EMPTY: Stop = { text: "", point: null, name: null };
const NOT_ASKED: Location = { point: null, accuracy: null, status: "idle" };
const NO_OPTIONS: Option[] = [];

const other = (end: End): End => (end === "origin" ? "destination" : "origin");

/**
 * Her start, her destination and what she asks for are kept in this page and nowhere else: not in the address, not in
 * storage and not in the memory of TanStack Query. They are gone when she leaves.
 */
export default function SafeRoute() {
  const navigate = useNavigate();
  const location = useLocation();
  const [stops, setStops] = useState({ origin: EMPTY, destination: EMPTY });
  const [locationIsFor, setLocationIsFor] = useState<End | null>(null);
  const [mode, setMode] = useState<Mode>("walk");
  const [preference, setPreference] = useState<Preference>("balanced");
  const [checked, setChecked] = useState(false); // she pressed "Compare routes" while something was missing
  const [moving, setMoving] = useState<End | null>(null); // the end that she wants to set with a press on the map
  const [chosen, setChosen] = useState<{ id: RouteId; street: number | null } | null>(null);
  const [showsPlaces, setShowsPlaces] = useState(false);
  const [map, setMap] = useState<LeafletMap | null>(null); // null until the file of the map is here
  const fields = { origin: useRef<HTMLInputElement>(null), destination: useRef<HTMLInputElement>(null) };
  const compareButton = useRef<HTMLButtonElement>(null);
  const routesHeading = useRef<HTMLHeadingElement>(null);
  const mapSection = useRef<HTMLElement>(null);

  // The last thing she did counts. So a late answer of the browser does not replace an end that she chose meanwhile.
  const position = locationIsFor && location.point && { text: "Your position", point: location.point, name: null };
  const trip = position ? { ...stops, [locationIsFor]: position } : stops;
  const { origin, destination } = trip;

  const question: Question | null =
    origin.point && destination.point
      ? {
          origin: origin.point,
          destination: destination.point,
          mode,
          preference,
          // Only for her own list of recent routes, when she has turned that on.
          origin_name: origin.name,
          destination_name: destination.name,
        }
      : null;
  const comparison = useComparison(question);
  const answer = comparison.status === "done" ? comparison.answer : null;
  const options = answer?.options ?? NO_OPTIONS;
  const selected = options.find(({ id }) => id === (chosen?.id ?? answer?.recommended_id));
  const street = selected?.segments[chosen?.street ?? -1];

  // An end that is still missing. With both ends set, a stray press must not take her routes away.
  const nextEnd =
    moving ??
    ENDS.find((end) => !trip[end].point && !(locationIsFor === end && location.status === "asking")) ??
    null;

  useEffect(() => {
    // Only when she is still waiting there. The focus never leaves a field that she is using.
    if (!answer || document.activeElement !== compareButton.current) return;
    routesHeading.current!.focus({ preventScroll: true });
    routesHeading.current!.scrollIntoView({ block: "start" });
  }, [answer]);

  function choose(end: End, stop: Stop) {
    setStops((before) => ({ ...before, [end]: stop }));
    if (locationIsFor === end) setLocationIsFor(null);
    if (moving === end && stop.point) setMoving(null);
  }

  function askForLocation(end: End) {
    // What is chosen stays until the browser answers, and also when it fails.
    if (position) setStops({ ...trip, [locationIsFor]: { ...position, text: "Your earlier position" } });
    setLocationIsFor(end);
    location.request();
  }

  function swap() {
    setStops({ origin: stops.destination, destination: stops.origin });
    setLocationIsFor(locationIsFor && other(locationIsFor));
    setMoving(null);
  }

  function compare() {
    const missing = ENDS.find((end) => !trip[end].point);
    setChecked(!!missing);
    if (missing) return fields[missing].current!.focus();
    setChosen(null);
    setMoving(null);
    void comparison.compare();
  }

  function showOnMap(id: RouteId) {
    if (id !== selected?.id) setChosen({ id, street: null });
    mapSection.current!.scrollIntoView({ block: "nearest" });
  }

  function chooseStreet(id: RouteId, index: number) {
    setChosen({ id, street: index });
    const line = options.find((option) => option.id === id)!.segments[index]!.geometry;
    const { lat, lon } = line[Math.floor(line.length / 2)]!;
    map?.panInside([lat, lon], { padding: [60, 60] });
  }

  function startCheckIn() {
    const { point, name } = destination;
    navigate("/app/check-in", { state: { destination: { name: name ?? "Point on the map", ...point } } });
  }

  const orPress = map ? ", press on the map" : "";
  const problems = {
    origin: `Choose where you start. Pick a place from the search${orPress} or use your location.`,
    destination: `Choose where you are going. Pick a place from the search${orPress} or use your location.`,
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-3xl">SafeRoute</h1>
        <p className="mt-2">
          Compare up to three routes and see how they differ. The comparison is about what the map shows, not about
          safety.
        </p>
      </div>

      {/* The routes are before the map in the page, for screen readers and the Tab key. A phone shows the map first. */}
      <div className="grid grid-cols-1 gap-6 wrap-break-word lg:grid-cols-2 lg:grid-rows-[auto_1fr] lg:gap-8">
        <section aria-labelledby="trip-heading">
          <h2 id="trip-heading" className="text-xl">
            Your trip
          </h2>
          {/* The browser must not offer these answers to the next person who uses it. */}
          <form
            noValidate
            autoComplete="off"
            className="mt-3 space-y-5"
            onSubmit={(event: FormEvent) => {
              event.preventDefault();
              compare();
            }}
          >
            {ENDS.map((end) => (
              <div key={end}>
                <PlaceSearch
                  label={END_LABELS[end]}
                  nearHint={
                    <>
                      This search finds places by name. For what is close to you, use “Nearby Help” in the menu.
                    </>
                  }
                  inputRef={fields[end]}
                  text={trip[end].text}
                  // Another text is another place, until she chooses one from the list.
                  onTextChange={(text) => choose(end, { text, point: null, name: null })}
                  onSelect={({ lat, lon, name, name_en }) =>
                    choose(end, { text: name_en ?? name, point: { lat, lon }, name: name_en ?? name })
                  }
                  error={checked && !trip[end].point ? problems[end] : undefined}
                />
                <Button variant="quiet" className="-ml-4" onClick={() => askForLocation(end)}>
                  <Icon name="locate" />
                  <span>
                    Use my location <span className="sr-only">as the {END_LABELS[end].toLowerCase()}</span>
                  </span>
                </Button>
                <LocationMessage location={locationIsFor === end ? location : NOT_ASKED}>
                  {map ? "Search for a place or press on the map instead." : "Search for a place instead."}
                </LocationMessage>
              </div>
            ))}
            <Button variant="secondary" onClick={swap}>
              Swap start and destination
            </Button>
            <p className="text-sm">
              SheRoute asks for your position only when you press “Use my location”. Your start and your destination are
              used for this comparison. They are saved only if you are signed in and have turned on route history.
            </p>

            <fieldset>
              <legend className="font-semibold">How do you travel?</legend>
              <div className="flex flex-wrap gap-x-8">
                <Field type="radio" name="mode" label="Walk" checked={mode === "walk"} onChange={() => setMode("walk")} />
                <Field
                  type="radio"
                  name="mode"
                  label="Drive"
                  checked={mode === "drive"}
                  onChange={() => setMode("drive")}
                />
              </div>
            </fieldset>

            <fieldset>
              <legend className="font-semibold">What matters to you?</legend>
              {(Object.keys(PREFERENCES) as Preference[]).map((key) => (
                <Field
                  key={key}
                  type="radio"
                  name="preference"
                  label={PREFERENCES[key].label}
                  hint={PREFERENCES[key].hint[mode]}
                  disabled={key === "lower_exposure"}
                  className={key === "lower_exposure" ? "**:cursor-not-allowed" : ""}
                  checked={preference === key}
                  onChange={() => setPreference(key)}
                />
              ))}
            </fieldset>

            <Button type="submit" ref={compareButton} busy={comparison.status === "running"} className="w-full sm:w-auto">
              Compare routes
            </Button>
          </form>

          <p role="status" className="mt-3 empty:mt-0">
            {comparison.status === "running" &&
              "Comparing routes. This can take several seconds. You can still change your choices."}
            {comparison.status === "changed" &&
              "Your choices changed. Press “Compare routes” to see the routes for them."}
            {comparison.status === "done" &&
              (options.length === 1 ? "1 route found." : `${options.length} routes found.`)}
          </p>
          {comparison.status === "failed" && (
            <div className="mt-3">
              <ErrorState
                title="The routes were not compared"
                message={comparison.error.message}
                onRetry={
                  canTryAgain(comparison.error)
                    ? () => {
                        compareButton.current!.focus(); // the button "Try again" goes away
                        compare();
                      }
                    : undefined
                }
              />
            </div>
          )}
        </section>

        {answer && question && selected && (
          <Results
            answer={answer}
            question={question}
            selectedId={selected.id}
            selectedStreet={chosen?.street ?? null}
            onShow={showOnMap}
            onStreet={chooseStreet}
            headingRef={routesHeading}
          >
            <div className="mt-6">
              <p>Going now? In Safety Check-in, you say when you expect to arrive, and you can share the trip yourself.</p>
              <Button variant="secondary" className="mt-3" onClick={startCheckIn}>
                <Icon name="check" />
                Start a check-in for this trip
              </Button>
            </div>
          </Results>
        )}

        <section
          ref={mapSection}
          aria-labelledby="map-heading"
          // On a wide screen that is not high, the lines under the map scroll inside this column.
          className="scroll-mt-4 lg:sticky lg:top-4 lg:col-start-2 lg:row-span-2 lg:row-start-1 lg:-m-2 lg:max-h-[calc(100dvh-2rem)] lg:self-start lg:overflow-y-auto lg:p-2"
        >
          <h2 id="map-heading" className="text-xl">
            Map
          </h2>
          <div className={`mt-2 mb-3 ${map ? "" : "invisible"}`}>
            <p role="status" className="text-sm">
              {nextEnd
                ? `Press on the map to set the ${END_LABELS[nextEnd].toLowerCase()}.`
                : "To move the start or the destination, choose it here first."}
            </p>
            <div role="group" aria-label="What a press on the map sets" className="mt-2 flex flex-wrap gap-2">
              {ENDS.map((end) => (
                <Button
                  key={end}
                  variant="secondary"
                  aria-pressed={nextEnd === end}
                  className="max-w-full flex-wrap py-1! aria-pressed:border-plum! aria-pressed:bg-blush!"
                  onClick={() => setMoving(moving === end ? null : end)}
                >
                  <EndSign end={end} />
                  {END_LABELS[end]}
                </Button>
              ))}
            </div>
          </div>
          <MapSlot className={MAP_HEIGHT}>
            <RouteMap
              ref={setMap}
              className={MAP_HEIGHT}
              stops={trip}
              options={options}
              selectedId={selected?.id ?? null}
              selectedStreet={chosen?.street ?? null}
              onSelect={nextEnd ? undefined : (id, index) => setChosen({ id, street: index })}
              onPick={
                nextEnd ? (point) => choose(nextEnd, { text: "Point on the map", point, name: null }) : undefined
              }
              places={showsPlaces ? (selected?.facilities ?? []) : []}
            />
          </MapSlot>
          <div role="status" className="mt-3 empty:mt-0">
            {selected && street && (
              <div className="rounded-control bg-blush px-4 py-3">
                <p className="text-sm">Marked on the map</p>
                <p>
                  <strong dir="auto">{streetName(street)}</strong> on Option {selected.id}, {distance(street.length_m)}
                </p>
                <p className="text-sm">
                  Walkway: {walkwayOf(street)}. Street lighting: {lightingOf(street)}.
                </p>
              </div>
            )}
          </div>
          {selected && (
            <div className="mt-3 space-y-3">
              {selected.facilities.length > 0 && (
                <Field
                  type="checkbox"
                  label={`Show the places near option ${selected.id}`}
                  checked={showsPlaces}
                  onChange={() => setShowsPlaces(!showsPlaces)}
                />
              )}
              <Legend
                title={showsPlaces ? "Lines and signs on the map" : "Lines on the map"}
                items={[
                  ...routeLegend(options.map(({ id }) => id)),
                  ...facilityLegend(
                    showsPlaces ? FACILITY_TYPE_KEYS.filter((type) => selected.facilities.some((it) => it.type === type)) : [],
                  ),
                ]}
              />
              {options.length > 1 && (
                <p className="text-sm">
                  Where routes share a street, their lines lie on top of each other, with the marked route on top. Press
                  on a line to see what the map says about that street.
                </p>
              )}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}

/** Nothing that she chose is wrong, so the same question can work a moment later. */
const canTryAgain = ({ code }: ApiError) => ["too_busy", "offline", "server_error"].includes(code);

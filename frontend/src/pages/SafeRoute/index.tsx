import type { Map as LeafletMap } from "leaflet";
import { type FormEvent, useEffect, useRef, useState } from "react";
import { useLocation as useAddress, useNavigate } from "react-router";

import { showRouteToRumi } from "../../components/chatbot/route-facts";
import { Button } from "../../components/common/Button";
import { ErrorState } from "../../components/common/ErrorState";
import { Field } from "../../components/common/Field";
import { Icon } from "../../components/common/Icon";
import { FACILITY_TYPE_KEYS, facilityLegend } from "../../components/maps/facility-types";
import { Legend } from "../../components/maps/Legend";
import { LocationMessage } from "../../components/maps/LocationMessage";
import { lazyMap, MapSlot } from "../../components/maps/MapSlot";
import { PlaceSearch } from "../../components/maps/PlaceSearch";
import { roomForSign } from "../../components/maps/room";
import { type RouteId, routeLegend } from "../../components/maps/route-lines";
import { forOnePerson } from "../../hooks/forOnePerson";
import { NOT_ASKED, useLocation } from "../../hooks/useLocation";
import type { ApiError } from "../../services/api";
import { distance, isInside, LEEDS } from "../../services/area";
import { FullViewButton, PanelButton, useFullView } from "../SafetyMap/Workspace";
import { PriorityForm } from "./PriorityForm";
import { Results } from "./Results";
import {
  type End,
  END_LABELS,
  ENDS,
  EndSign,
  knownTo,
  lightingOf,
  type Mode,
  type Option,
  preferenceOf,
  PRESETS,
  type Priorities,
  type Question,
  type Stop,
  streetName,
  useNameWithTime,
  walkwayOf,
} from "./trip";
import { useComparison } from "./useComparison";

const RouteMap = lazyMap(() => import("./RouteMap"));

/** Below `lg` the map has a height of its own. From there on it fills the window beside the panel. */
const MAP_HEIGHT = "h-[clamp(14rem,46svh,26rem)] lg:h-full";

const WIDE = "(min-width: 64rem)"; // `lg` in Tailwind: the map is beside the cards

const EMPTY: Stop = { text: "", point: null, name: null };
const NO_OPTIONS: Option[] = [];

const other = (end: End): End => (end === "origin" ? "destination" : "origin");

/**
 * Her start, her destination and what she asks for are kept in this page and nowhere else: not in the address, not in
 * storage and not in the memory of TanStack Query. They are gone when she leaves.
 */
export default forOnePerson(SafeRoute);

function SafeRoute() {
  const navigate = useNavigate();
  const location = useLocation();
  const [stops, setStops] = useBroughtStops();
  const [locationIsFor, setLocationIsFor] = useState<End | null>(null);
  const [mode, setMode] = useState<Mode>("walk");
  const [priorities, setPriorities] = useState<Priorities>(PRESETS.balanced.priorities);
  const [panelOpen, setPanelOpen] = useState(true);
  const fullView = useFullView();
  const [checked, setChecked] = useState(false); // she pressed "Find routes" while something was missing
  const [moving, setMoving] = useState<End | null>(null); // the end that she wants to set with a press on the map
  const [chosen, setChosen] = useState<{ id: RouteId; street: number | null } | null>(null);
  const [showsPlaces, setShowsPlaces] = useState(false);
  const [map, setMap] = useState<LeafletMap | null>(null); // null until the file of the map is here
  const fields = { origin: useRef<HTMLInputElement>(null), destination: useRef<HTMLInputElement>(null) };
  const compareButton = useRef<HTMLButtonElement>(null);
  const routesHeading = useRef<HTMLHeadingElement>(null);
  const errorBox = useRef<HTMLDivElement>(null);
  const mapBox = useRef<HTMLDivElement>(null);

  // The last thing she did counts. So a late answer of the browser does not replace an end that she chose meanwhile.
  const { point, accuracy, foundAt } = location;
  const position = locationIsFor &&
    point && { text: `Your position${knownTo(accuracy)}`, point, name: null, accuracy, foundAt };
  const ends = position ? { ...stops, [locationIsFor]: position } : stops;
  const origin = useNameWithTime(ends.origin);
  const destination = useNameWithTime(ends.destination);
  const trip = { origin, destination };

  const question: Question | null =
    origin.point && destination.point
      ? {
          origin: origin.point,
          destination: destination.point,
          mode,
          preference: preferenceOf(priorities),
          priorities,
          // Only for her own list of recent routes, when she has turned that on.
          origin_name: origin.name,
          destination_name: destination.name,
        }
      : null;
  const comparison = useComparison(question);
  const answer = comparison.status === "done" ? comparison.answer : null;
  const error = comparison.status === "failed" ? comparison.error : null;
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
    if (document.activeElement !== compareButton.current) return;
    if (error) errorBox.current!.scrollIntoView({ block: "nearest" });
    if (!answer) return;
    routesHeading.current!.focus({ preventScroll: true });
    routesHeading.current!.scrollIntoView({ block: "start" });
  }, [answer, error]);

  useEffect(() => {
    if (answer) setPanelOpen(true); // the routes in words are there
  }, [answer]);

  const selectedId = selected?.id;
  useEffect(() => {
    if (!answer?.ranking || !selectedId) return;
    showRouteToRumi({
      chosen: selectedId,
      mode,
      summary: answer.ranking.summary,
      options: answer.ranking.options.map(({ id, reason, factors }) => ({
        id,
        reason,
        distance_m: answer.options.find((option) => option.id === id)!.distance_m,
        facts: factors.map(({ label, value }) => ({ label, value })),
      })),
    });
    return () => showRouteToRumi(null);
  }, [answer, selectedId, mode]);

  // Leaflet does not see that its box has another size.
  useEffect(() => void map?.invalidateSize(), [map, panelOpen, fullView.isOn]);

  function choose(end: End, stop: Stop) {
    setStops((before) => ({ ...before, [end]: stop }));
    if (locationIsFor === end) setLocationIsFor(null);
    if (moving === end && stop.point) setMoving(null);
  }

  function askForLocation(end: End) {
    // What is chosen stays until the browser answers, and also when it fails.
    if (position) {
      const earlier = { ...position, text: `Your earlier position${knownTo(accuracy)}` };
      setStops({ ...stops, [locationIsFor]: earlier });
    }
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
    compareButton.current!.focus(); // Safari does not do this by itself, and the button "Try again" goes away
    setChosen(null);
    setMoving(null);
    void comparison.compare();
  }

  function showOnMap(id: RouteId) {
    if (id !== selected?.id) setChosen({ id, street: null });
    // The map itself, because on a phone there is no room for all that belongs to it.
    // With large text on a low screen it is higher than that room, and "nearest" would then show its lower edge.
    const block = window.matchMedia?.(WIDE).matches ? "nearest" : "start";
    (map?.getContainer() ?? mapBox.current!).scrollIntoView({ block });
  }

  function chooseStreet(id: RouteId, index: number) {
    setChosen({ id, street: index });
    const line = options.find((option) => option.id === id)!.segments[index]!.geometry;
    const { lat, lon } = line[Math.floor(line.length / 2)]!;
    map?.panInside([lat, lon], roomForSign());
  }

  function startCheckIn() {
    const { point, name, accuracy } = destination;
    const words = name ?? `Point on the map${knownTo(accuracy)}`;
    navigate("/app/check-in", { state: { destination: { name: words, ...point } } });
  }

  const orPress = map ? ", press on the map" : "";
  const problems = {
    origin: `Choose where you start. Pick a place from the search${orPress} or use your location.`,
    destination: `Choose where you are going. Pick a place from the search${orPress} or use your location.`,
  };

  return (
    // The map takes the window from `lg` on, and the panel with the trip and the routes scrolls beside it. In the page
    // the panel comes first, for screen readers and the Tab key.
    <div
      className={`flex flex-col wrap-break-word lg:h-dvh lg:flex-row-reverse ${
        fullView.isOn ? "fixed inset-0 z-[1050] overflow-y-auto bg-pearl lg:overflow-hidden" : "lg:-mb-(--page-end)"
      }`}
    >
      <div
        id="map-panel"
        className={`contents lg:relative lg:h-full lg:w-[clamp(22rem,31vw,30rem)] lg:shrink-0 lg:space-y-6 lg:overflow-y-auto lg:border-l lg:border-blush lg:bg-white lg:p-5 lg:pb-[calc(var(--dock-height)+1rem)] ${panelOpen ? "lg:block" : "lg:hidden"}`}
      >
        <div className="p-4 pb-0 lg:p-0">
          <h1 className="text-3xl wrap-break-word">SafeRoute</h1>
          <p className="mt-2">
            Say where you are going and what matters to you. SheRoute compares the ways there and explains the
            difference. It is a comparison of what is known, not a promise of safety.
          </p>
        </div>

        <div className="p-4 pb-0 lg:p-0">
        <section aria-labelledby="trip-heading">
          <h2 id="trip-heading" className="text-xl">
            Your trip
          </h2>
          {/* The browser must not offer these answers to the next person who uses it. */}
          <form
            noValidate
            autoComplete="off"
            className="mt-3 space-y-5 max-sm:space-y-3"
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
                  error={
                    checked && !trip[end].point
                      ? problems[end]
                      : error && isAbout(error, end)
                        ? error.message
                        : undefined
                  }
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

            <fieldset className="min-w-0">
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

            <PriorityForm mode={mode} priorities={priorities} onChange={setPriorities} />

            <Button type="submit" ref={compareButton} busy={comparison.status === "running"} className="w-full sm:w-auto">
              Find routes
            </Button>
          </form>

          <p role="status" className="mt-3 empty:mt-0">
            {comparison.status === "running" &&
              "Comparing routes. This can take several seconds. You can still change your choices."}
            {comparison.status === "changed" &&
              "Your choices changed. Press “Find routes” to see the routes for them."}
            {comparison.status === "done" &&
              (options.length === 1 ? "1 route found." : `${options.length} routes found.`)}
          </p>
          {error && (
            <div ref={errorBox} className="mt-3">
              <ErrorState
                title="The routes were not compared"
                message={error.message}
                onRetry={canTryAgain(error) ? compare : undefined}
              />
            </div>
          )}
        </section>

        </div>

        <div className="order-last p-4 empty:hidden lg:p-0">
        {answer && question && selected && (
          <Results
            answer={answer}
            question={question}
            stops={trip}
            selectedId={selected.id}
            selectedStreet={chosen?.street ?? null}
            onShow={showOnMap}
            onStreet={chooseStreet}
            headingRef={routesHeading}
          >
            <div className="mt-6">
              <p className="mb-3 text-sm">These results go away when you leave this page, even if route history is on.</p>
              <p className="font-semibold">Going with option {selected.id}?</p>
              <p>In Safety Check-in, you say when you expect to arrive, and you can share the trip with someone you trust.</p>
              <Button variant="secondary" className="mt-3" onClick={startCheckIn}>
                <Icon name="check" />
                Start a check-in for this trip
              </Button>
            </div>
          </Results>
        )}

        </div>
      </div>

      <section aria-labelledby="map-heading" className="flex min-w-0 flex-col gap-2 p-3 lg:h-full lg:flex-1 lg:pb-1">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 id="map-heading" className="text-xl">
            Map
          </h2>
          <PanelButton open={panelOpen} onChange={setPanelOpen} />
        </div>
          <div className={map ? "" : "invisible"}>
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
          <div ref={mapBox} className="lg:min-h-0 lg:flex-1">
            <MapSlot fill className={MAP_HEIGHT}>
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
                fill
                controls={<FullViewButton view={fullView} />}
                overlay={
                  selected && (
                    <details className="mt-3 rounded-control border border-rose bg-white/95 p-3 lg:shadow-raised">
                      <summary className="cursor-pointer text-sm font-semibold">Legend and places</summary>
                      <div className="mt-2 max-h-56 space-y-3 overflow-y-auto">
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
                    </details>
                  )
                }
                answer={
          <div role="status" className="mt-3 rounded-control bg-white empty:hidden lg:shadow-raised">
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
                }
                places={showsPlaces ? (selected?.facilities ?? []) : []}
              />
            </MapSlot>
          </div>
      </section>
    </div>
  );
}

type BroughtPlace = { name: string | null; lat: number; lon: number };

/**
 * Other pages can hand over one end or both:
 * `navigate("/app/route", { state: { destination: { name, lat, lon }, origin: … } })`.
 * They are taken out of the navigation, so that they do not stay in the history of the browser.
 */
function useBroughtStops() {
  const { state } = useAddress();
  const navigate = useNavigate();
  const stops = useState(() => ({ origin: broughtStop(state, "origin"), destination: broughtStop(state, "destination") }));
  useEffect(() => {
    if (state !== null) void navigate(".", { replace: true, state: null });
  }, [state, navigate]);
  return stops;
}

function broughtStop(state: unknown, end: End): Stop {
  const { name, lat, lon } = (state as Partial<Record<End, Partial<BroughtPlace>>> | null)?.[end] ?? {};
  if (typeof lat !== "number" || typeof lon !== "number" || !isInside({ lat, lon }, LEEDS)) return EMPTY;
  const known = typeof name === "string" && name.trim() ? name.trim() : null;
  return { text: known ?? "Point on the map", point: { lat, lon }, name: known };
}

/** The words of the API for the end that it means. A test in the backend holds on to them. */
const WORDS_FOR = { origin: "your starting point", destination: "your destination" };
const isAbout = ({ code, message }: ApiError, end: End) =>
  ["outside_area", "no_road_nearby"].includes(code) && message.includes(WORDS_FOR[end]);

/** Nothing that she chose is wrong, so the same question can work a moment later. */
const canTryAgain = ({ code }: ApiError) => ["too_busy", "offline", "server_error"].includes(code);

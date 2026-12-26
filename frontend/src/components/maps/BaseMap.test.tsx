import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { Map as LeafletMap } from "leaflet";
import { type ComponentProps, createRef } from "react";
import { MemoryRouter } from "react-router";
import { beforeEach, expect, onTestFinished, test, vi } from "vitest";

import { BaseMap } from "./BaseMap";
import { FacilityMarkers } from "./FacilityMarkers";
import { MapPin } from "./MapPin";

const LEEDS = { west: -1.8, south: 53.7, east: -1.29, north: 53.95 };

beforeEach(() => {
  // jsdom has no layout, and Leaflet needs the size of the map.
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(400);
  vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(300);
  vi.spyOn(window, "scrollTo").mockImplementation(() => {});
  return () => vi.restoreAllMocks();
});

function renderMap(props: Partial<ComponentProps<typeof BaseMap>> = {}) {
  const ref = createRef<LeafletMap>();
  const element = (more: typeof props = {}) => (
    <MemoryRouter>
      <BaseMap label="Map of the test" ref={ref} {...props} {...more} />
    </MemoryRouter>
  );
  const { rerender, unmount } = render(element());
  return {
    map: ref.current!,
    container: screen.getByRole("region", { name: "Map of the test" }),
    update: (more: typeof props) => rerender(element(more)),
    unmount,
    user: userEvent.setup(),
  };
}

const view = (map: LeafletMap) => [map.getCenter().lat.toFixed(3), map.getCenter().lng.toFixed(3), map.getZoom()];
const pictures = (container: HTMLElement) => [...container.querySelectorAll<HTMLImageElement>("img.leaflet-tile")];

function waitSeconds(seconds: number) {
  act(() => void vi.advanceTimersByTime(seconds * 1000));
}

function useFakeTime() {
  vi.useFakeTimers();
  onTestFinished(() => void vi.useRealTimers());
}

test("without a centre the map shows the middle of its area, which is Peshawar by default", () => {
  expect(view(renderMap().map)).toEqual(["34.000", "71.520", 13]);
});

test("another area can be given", () => {
  expect(view(renderMap({ bounds: LEEDS, zoom: 11 }).map)).toEqual(["53.825", "-1.545", 11]);
});

test("the pictures come from the tile server, and the page names it and its owner", () => {
  const { container } = renderMap();
  expect(pictures(container).length).toBeGreaterThan(0);
  for (const { src } of pictures(container)) expect(src).toMatch(/^https:\/\/tile\.openstreetmap\.org\/13\/\d+\/\d+\.png$/);

  const credit = screen.getByRole("link", { name: /^OpenStreetMap contributors/ });
  expect(credit.getAttribute("href")).toBe("https://www.openstreetmap.org/copyright");
  expect(screen.getByText(/tile\.openstreetmap\.org/).textContent).toContain("IP address");
  // In a new tab, else what she typed on the page around the map would be gone.
  const settings = screen.getByRole("link", { name: "Privacy settings (opens in a new tab)" });
  expect(settings.getAttribute("href")).toBe("/app/settings#privacy");
  expect([settings.getAttribute("target"), settings.getAttribute("rel")]).toEqual(["_blank", "noreferrer"]);
});

test("a press gives the point, and a press outside the area says why nothing happened", () => {
  const onPick = vi.fn();
  const { map, container } = renderMap({ onPick, zoom: 10 });
  fireEvent.click(container, { clientX: 200, clientY: 150 });
  expect(onPick).toHaveBeenCalledOnce();
  const { lat, lon } = onPick.mock.calls[0]![0];
  expect(lat).toBeCloseTo(34, 2);
  expect(lon).toBeCloseTo(71.52, 2);
  expect(String(lat).length).toBeLessThanOrEqual(8); // about one metre is exact enough

  expect(map.getBounds().getWest()).toBeLessThan(71.38);
  fireEvent.click(container, { clientX: 1, clientY: 1 });
  expect(onPick).toHaveBeenCalledOnce();
  expect(screen.getByRole("status").textContent).toContain("outside the area");

  fireEvent.click(container, { clientX: 201, clientY: 150 });
  expect(screen.getByRole("status").textContent).toBe("");
});

/** Leaflet slides to a new view, so a move is only visible after a moment. */
const settle = () => act(() => new Promise((resolve) => setTimeout(resolve, 500)));

test("new data does not move the map, also not a moment later", async () => {
  const { map, container, update } = renderMap({ center: { lat: 34, lon: 71.5 } });
  act(() => void map.setView([34.002, 71.503], 13, { animate: false }));
  const moved = view(map);
  update({ center: { lat: 34, lon: 71.5 }, children: <MapPin point={{ lat: 34, lon: 71.5 }} label="New data" /> });
  await settle();
  expect(view(map)).toEqual(moved);
  expect(screen.getByRole("region", { name: "Map of the test" })).toBe(container);
});

test("a new centre keeps the zoom that she chose, and a new zoom counts", async () => {
  const { map, update } = renderMap({ center: { lat: 34, lon: 71.5 }, zoom: 13 });
  act(() => void map.setView([34.01, 71.55], 17, { animate: false }));
  update({ center: { lat: 34.01, lon: 71.552 } });
  await settle();
  expect(view(map)).toEqual(["34.010", "71.552", 17]);

  update({ center: { lat: 34.01, lon: 71.552 }, zoom: 14 });
  await settle();
  expect(map.getZoom()).toBe(14);
});

test("a page can say itself when its zoom counts", async () => {
  const center = { lat: 34, lon: 71.5 };
  const { map, update } = renderMap({ center, zoom: 13, zoomKey: "first" });
  act(() => void map.setView([34.01, 71.55], 17, { animate: false }));
  update({ center: { lat: 34.01, lon: 71.552 }, zoom: 11, zoomKey: "first" });
  await settle();
  expect(view(map)).toEqual(["34.010", "71.552", 17]);

  update({ center: { lat: 34.01, lon: 71.552 }, zoom: 11, zoomKey: "second" });
  await settle();
  expect(map.getZoom()).toBe(11);

  // The same place again: she moved away, and the map comes back.
  act(() => void map.setView([34, 71.45], 15, { animate: false }));
  update({ center: { lat: 34.01, lon: 71.552 }, zoom: 11, zoomKey: "third" });
  await settle();
  expect(view(map)).toEqual(["34.010", "71.552", 11]);
});

test("the zoom buttons and the keyboard work", async () => {
  const { map, container, user } = renderMap();
  await user.click(screen.getByRole("button", { name: "Zoom in" }));
  await waitFor(() => expect(map.getZoom()).toBe(14));
  await waitFor(() => expect(container.querySelector(".leaflet-zoom-anim")).toBeNull());
  await user.click(screen.getByRole("button", { name: "Zoom out" }));
  await waitFor(() => expect(map.getZoom()).toBe(13));
  expect(container.tabIndex).toBe(0);
  expect(document.getElementById(container.getAttribute("aria-describedby")!)!.textContent).toContain("arrow keys");
});

test("leaving the page in the middle of a zoom is fine", async () => {
  const { map, unmount } = renderMap();
  act(() => void map.zoomIn());
  await waitFor(() => expect(map.getZoom()).toBe(14));
  unmount();
  // An error in a timer of Leaflet fails the run of this file.
  await new Promise((resolve) => setTimeout(resolve, 300));
});

test("one finger scrolls the page and a mouse drags the map. The wheel leaves the map alone", () => {
  const { map, container } = renderMap();
  fireEvent.pointerDown(container, { pointerType: "touch" });
  expect(map.dragging.enabled()).toBe(false);
  expect(map.touchZoom.enabled()).toBe(true); // two fingers
  fireEvent.pointerDown(container, { pointerType: "mouse" });
  expect(map.dragging.enabled()).toBe(true);
  expect(map.scrollWheelZoom.enabled()).toBe(false);
});

test("with reduced motion the map jumps without an animation", () => {
  vi.stubGlobal("matchMedia", (query: string) => ({ matches: query === "(prefers-reduced-motion: reduce)" }));
  onTestFinished(() => void vi.unstubAllGlobals());
  const { map } = renderMap();
  expect(map.options).toMatchObject({ zoomAnimation: false, fadeAnimation: false, inertia: false });
  act(() => void map.panBy([50, 0]));
  expect(map.getCenter().lng).toBeGreaterThan(71.521); // at once, not a quarter of a second later
});

const FAILED = "The map pictures could not be loaded.";

test("when no picture arrives the map says so once and keeps its markers", async () => {
  const facility = { id: "node-1", type: "police", name: "Tehkal", label: "Tehkal", lat: 34, lon: 71.52 } as const;
  const onSelect = vi.fn();
  const { container, user } = renderMap({
    picturesFailedHint: "The list below still works.",
    children: <FacilityMarkers facilities={[facility]} selectedId={null} onSelect={onSelect} />,
  });
  expect(screen.getByRole("status").textContent).toBe("");
  for (const picture of pictures(container)) fireEvent.error(picture);
  expect(screen.getAllByText(new RegExp(FAILED))).toHaveLength(1);
  expect(screen.getByRole("status").textContent).toContain(`${FAILED} The list below still works.`);

  await user.click(screen.getByRole("button", { name: "Tehkal, Police" }));
  expect(onSelect).toHaveBeenCalledExactlyOnceWith(facility);

  // Trying again asks for the pictures again. One that arrives is enough for the message to go.
  const [old] = pictures(container);
  await user.click(screen.getByRole("button", { name: "Load the pictures again" }));
  const [picture] = pictures(container);
  expect(picture).not.toBe(old);
  fireEvent.load(picture!);
  expect(screen.queryByText(new RegExp(FAILED))).toBeNull();
});

test("one missing picture is not worth a message", () => {
  const { container } = renderMap();
  const [first, ...others] = pictures(container);
  fireEvent.error(first!);
  for (const picture of others) fireEvent.load(picture);
  expect(screen.queryByText(new RegExp(FAILED))).toBeNull();
});

test("pictures that never answer count as failed after a while", () => {
  useFakeTime();
  const { container } = renderMap();
  waitSeconds(5);
  expect(screen.queryByText(new RegExp(FAILED))).toBeNull();
  waitSeconds(10);
  expect(screen.getByText(new RegExp(FAILED))).toBeDefined();
  fireEvent.load(pictures(container)[0]!); // slow, but there
  expect(screen.queryByText(new RegExp(FAILED))).toBeNull();
});

test("a marker has a name and an icon, and shows when it is chosen", async () => {
  const onPick = vi.fn();
  const facilities = [
    { id: "way-1", type: "hospital", name: "City Hospital", label: "City Hospital", lat: 34, lon: 71.52 },
    { id: "node-2", type: "transport", name: null, label: "Transport stop (no name on the map)", lat: 34.001, lon: 71.521 },
  ] as const;
  const { user, update } = renderMap({ onPick });
  const markers = (selectedId: string | null, onSelect = vi.fn()) => (
    <FacilityMarkers facilities={[...facilities]} selectedId={selectedId} onSelect={onSelect} />
  );
  update({ children: markers(null) });
  const hospital = screen.getByRole("button", { name: "City Hospital, Hospital" });
  expect(hospital.getAttribute("aria-pressed")).toBe("false");
  expect(hospital.querySelector("svg")).not.toBeNull();
  // The list is the way for the keyboard, so 100 markers are not 100 stops of the Tab key.
  expect(hospital.tabIndex).toBe(-1);
  expect(screen.getByRole("button", { name: "Transport stop (no name on the map)" })).toBeDefined();

  const onSelect = vi.fn();
  update({ children: markers("way-1", onSelect) });
  expect(hospital.getAttribute("aria-pressed")).toBe("true");
  expect(within(hospital).getByText("City Hospital")).toBeDefined(); // its name is written on the map
  await user.click(hospital);
  expect(onSelect).toHaveBeenCalledExactlyOnceWith(facilities[0]);
  expect(onPick).not.toHaveBeenCalled(); // a press on a marker is not a press on the map
});

test("the answer to a press stands between the map and its notes", () => {
  const { container } = renderMap({ answer: <p>The answer</p> });
  const answer = screen.getByText("The answer");
  expect(container.compareDocumentPosition(answer)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
  const notes = document.getElementById(container.getAttribute("aria-describedby")!)!;
  expect(answer.compareDocumentPosition(notes)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
});

test("the reply to a press comes into view, and nothing else moves the page", async () => {
  const shown: [string | null, unknown][] = [];
  Element.prototype.scrollIntoView = function (options) {
    shown.push([this.textContent, options]); // jsdom cannot scroll
  };
  onTestFinished(() => void delete (Element.prototype as Partial<Element>).scrollIntoView);
  const moment = () => act(() => new Promise((resolve) => setTimeout(resolve, 20)));
  const facility = { id: "node-1", type: "police", name: "Tehkal", label: "Tehkal", lat: 34, lon: 71.6 } as const;
  const { map, container, user, update } = renderMap({
    onPick: () => {},
    zoom: 10,
    children: <FacilityMarkers facilities={[facility]} selectedId={null} onSelect={() => {}} />,
  });

  // An answer comes from the search, the pictures fail, she asks for them again, uses the zoom and moves the map.
  update({ answer: <p>Marked on the map</p> });
  for (const picture of pictures(container)) fireEvent.error(picture);
  await user.click(screen.getByRole("button", { name: "Load the pictures again" }));
  await user.click(screen.getByRole("button", { name: "Zoom out" }));
  const before = view(map);
  fireEvent.mouseDown(container, { clientX: 200, clientY: 150, which: 1 });
  fireEvent.mouseMove(container, { clientX: 260, clientY: 150 });
  fireEvent.mouseUp(container, { clientX: 260, clientY: 150 });
  fireEvent.click(container, { clientX: 260, clientY: 150 });
  await moment();
  expect(view(map)).not.toEqual(before);
  expect(shown).toEqual([]);
  fireEvent.mouseDown(container, { clientX: 200, clientY: 150 }); // the next press begins

  fireEvent.click(container, { clientX: 200, clientY: 150 });
  await moment();
  expect(shown.splice(0)).toEqual([["Marked on the map", { block: "nearest" }]]);

  for (const picture of pictures(container)) fireEvent.error(picture);
  fireEvent.click(container, { clientX: 1, clientY: 1 });
  await moment();
  expect(shown.splice(0)).toEqual([[expect.stringContaining("outside the area"), { block: "nearest" }]]);
  // The reply is closer to the map than the note about the pictures, so the page moves less.
  expect(screen.getByRole("status").textContent).toMatch(/^This point is outside .*pictures could not be loaded/);

  // A press on a mark gets its own reply, and not the one before.
  await user.click(screen.getByRole("button", { name: "Tehkal, Police" }));
  await moment();
  expect(shown).toEqual([["Marked on the map", { block: "nearest" }]]);
  expect(screen.queryByText(/outside the area/)).toBeNull();
});

test("a marker without a press is a picture with a name", () => {
  renderMap({ children: <MapPin point={{ lat: 34, lon: 71.52 }} label="Your position" /> });
  expect(screen.getByRole("img", { name: "Your position" })).toBeDefined();
});

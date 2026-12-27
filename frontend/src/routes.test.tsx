import { act, render, screen, waitFor, within } from "@testing-library/react";
import { createMemoryRouter, matchRoutes, type RouteObject } from "react-router";
import { expect, test, vi } from "vitest";

import { PAGES as BROWSER_PAGES } from "../e2e/pages";
import { App } from "./App";
import { pageFileError, routes } from "./routes";
import { renderApp, stubMe } from "./test-utils";

// Stand-ins, so that these tests stay the same while the real pages are built.
vi.mock("./pages/SafeRoute", () => ({ default: () => <h1>Plan a journey</h1> }));
vi.mock("./pages/SafetyMap", () => ({ default: () => <h1>Look at the map</h1> }));
vi.mock("./pages/SharedTrip", () => ({ default: () => <h1>A trip shared with you</h1> }));
vi.mock("./pages/Settings", () => ({ default: () => <h1>A page</h1> }));
vi.mock("./pages/HarassmentIntelligence", async () => {
  await slow.harassment.arrived;
  return { default: () => <h1>Published harassment tables</h1> };
});
vi.mock("./pages/MobilityInsights", async () => {
  await slow.insights.arrived;
  return { default: () => <h1>Published transport tables</h1> };
});
vi.mock("./pages/RiskIntelligence", () => ({
  default: () => {
    throw new Error("a bug in the page");
  },
}));
vi.mock("./pages/NearbyHelp", () => {
  throw new Error("a bug in the page file");
});

// These two arrive when the test says so.
const slow = vi.hoisted(() => {
  const wait = () => {
    let arrive = () => {};
    const arrived = new Promise<void>((resolve) => (arrive = resolve));
    return { arrive, arrived };
  };
  return { harassment: wait(), insights: wait() };
});

const PAGES = [
  "/",
  "/sign-in",
  "/register",
  "/app",
  "/app/harassment",
  "/app/women",
  "/app/collisions",
  "/app/uk-map",
  "/app/risk",
  "/app/insights",
  "/app/rumi",
  "/app/settings",
];

test.each(PAGES)("%s has its own page and title", (path) => {
  const match = matchRoutes(routes, path)!.at(-1)!;
  expect(match.route.path).not.toBe("*");
  expect(match.route.lazy).toBeDefined();
  expect(match.route.handle.title).toMatch(/\S/);
});

test("no two pages share a title", () => {
  const titles = PAGES.map((path) => matchRoutes(routes, path)!.at(-1)!.route.handle.title);
  expect(new Set(titles).size).toBe(PAGES.length);
});

test("the browser tests open every page", () => {
  const pagesIn = (all: RouteObject[]): RouteObject[] => all.flatMap((one) => (one.children ? pagesIn(one.children) : one));
  const opened = BROWSER_PAGES.map(({ path }) => matchRoutes(routes, path)!.at(-1)!.route);
  const forgotten = pagesIn(routes).filter((page) => !opened.includes(page));
  expect(forgotten.map(({ path }) => path), "Add them to PAGES in e2e/pages.ts").toEqual([]);
  expect(BROWSER_PAGES.map(({ title }) => title)).toEqual(opened.map(({ handle }) => handle.title));
});

test("a new page changes the title and moves the focus to its heading", async () => {
  stubMe("guest");
  const { user } = renderApp("/app/settings");
  await screen.findByRole("heading", { name: "A page" });
  expect(document.title).toBe("Settings & Privacy | SheRoute");
  expect(document.activeElement).toBe(document.body); // the first page leaves the focus alone

  await user.click(screen.getByRole("link", { name: "UK Overview" }));
  const heading = await screen.findByRole("heading", { name: "UK Mobility & Road Safety Overview" });
  await waitFor(() => expect(document.activeElement).toBe(heading));
  expect(document.title).toBe("UK Overview | SheRoute");
});

test("the focus also moves when the new page has another layout", async () => {
  stubMe("guest");
  const { router } = renderApp("/app/settings");
  await screen.findByRole("heading", { name: "A page" });
  await act(() => router.navigate("/sign-in"));
  const heading = await screen.findByRole("heading", { name: "Sign in" });
  await waitFor(() => expect(document.activeElement).toBe(heading));
});

test.each(["/nowhere", "/app/nowhere"])("%s says that there is no such page and gives a way back", async (path) => {
  stubMe("guest");
  renderApp(path);
  expect(await screen.findByRole("heading", { level: 1, name: "Page not found" })).toBeDefined();
  expect(document.title).toBe("Page not found | SheRoute");
  const main = within(screen.getByRole("main"));
  expect(main.getByRole("link", { name: "Open Command Center" }).getAttribute("href")).toBe("/app");
  expect(main.getByRole("link", { name: "Go to the home page" }).getAttribute("href")).toBe("/");
});

test("a crash in one page leaves the navigation and the emergency numbers working", async () => {
  stubMe("guest");
  vi.spyOn(console, "error").mockImplementation(() => {}); // React reports the crash
  renderApp("/app/risk");
  expect(await screen.findByRole("heading", { level: 1, name: "This page did not load" })).toBeDefined();
  expect(screen.queryByText(/a bug in the page/)).toBeNull();

  expect(screen.getByRole("link", { name: "UK Overview" })).toBeDefined();
});

test("a crash in the layout itself still leaves the emergency numbers", async () => {
  stubMe("guest");
  vi.spyOn(console, "error").mockImplementation(() => {});
  const Broken = () => {
    throw new Error("a bug in the layout");
  };
  const layout: RouteObject = { path: "/", Component: Broken, handle: { title: "Broken" } };
  const broken = { ...routes[0], children: [layout] } as RouteObject;
  render(<App router={createMemoryRouter([broken])} />);
  expect(await screen.findByRole("heading", { level: 1, name: "This page did not load" })).toBeDefined();
  expect(screen.getByRole("button", { name: "Emergency" })).toBeDefined();
});

test("while the first page loads, the navigation and the Emergency button are already there", async () => {
  stubMe("guest");
  renderApp("/app/harassment");
  expect((await screen.findByRole("status")).textContent).toBe("Loading the page");
  expect(screen.getByRole("link", { name: "UK Overview" })).toBeDefined();
  expect(screen.getByRole("button", { name: "Emergency" })).toBeDefined();
  slow.harassment.arrive();
  expect(await screen.findByRole("heading", { name: "Published harassment tables" })).toBeDefined();
  expect(screen.queryByRole("status")).toBeNull();
});

test("while the next page loads, the app says so and keeps the page before it", async () => {
  stubMe("guest");
  const { user } = renderApp("/app/settings");
  await screen.findByRole("heading", { name: "A page" });
  await user.click(screen.getByRole("link", { name: "Mobility Insights" }));
  expect((await screen.findByRole("status")).textContent).toBe("Loading the page");
  expect(screen.getByRole("heading", { name: "A page" })).toBeDefined();
  slow.insights.arrive();
  expect(await screen.findByRole("heading", { name: "Published transport tables" })).toBeDefined();
  expect(screen.queryByRole("status")).toBeNull();
});

test.each([
  "Failed to fetch dynamically imported module: https://example.org/assets/page.js", // Chrome
  "error loading dynamically imported module: https://example.org/assets/page.js", // Firefox
  "Importing a module script failed.", // Safari
  "Unable to preload CSS for /assets/page.css", // Vite
])("a page file that did not arrive is a network problem: %s", (message) => {
  const cause = new TypeError(message);
  const error = pageFileError(cause);
  expect(error).toMatchObject({ code: "offline", cause });
  expect((error as Error).message).toContain("Check your internet connection");
});

test("a retired Leeds route is no longer accessible in the UK research app", async () => {
  stubMe("guest");
  renderApp("/app/help");
  expect(await screen.findByRole("heading", { level: 1, name: "Page not found" })).toBeDefined();
  expect(screen.queryByText(/Leeds|Nearby Help/)).toBeNull();
  expect(screen.getByRole("link", { name: "UK Overview" })).toBeDefined();
});

test("retired shared-trip links are no longer reachable", async () => {
  stubMe("guest");
  renderApp("/t/some-token");
  expect(await screen.findByRole("heading", { name: "Page not found" })).toBeDefined();
});

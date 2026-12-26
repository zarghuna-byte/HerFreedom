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
  return { reports: wait(), insights: wait() };
});
vi.mock("./pages/CommunityReports", async () => {
  await slow.reports.arrived;
  return { default: () => <h1>Read the reports</h1> };
});
vi.mock("./pages/ReportsInsights", async () => {
  await slow.insights.arrived;
  return { default: () => <h1>Read the insights</h1> };
});

const PAGES = [
  "/",
  "/sign-in",
  "/register",
  "/t/some-token",
  "/app",
  "/app/route",
  "/app/map",
  "/app/risk",
  "/app/help",
  "/app/check-in",
  "/app/reports",
  "/app/insights",
  "/app/settings",
  "/app/moderation",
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
  const { user } = renderApp("/app/route");
  await screen.findByRole("heading", { name: "Plan a journey" });
  expect(document.title).toBe("SafeRoute | SheRoute");
  expect(document.activeElement).toBe(document.body); // the first page leaves the focus alone

  await user.click(screen.getByRole("link", { name: "Safety Map" }));
  const heading = await screen.findByRole("heading", { name: "Look at the map" });
  await waitFor(() => expect(document.activeElement).toBe(heading));
  expect(document.title).toBe("Safety Map | SheRoute");
});

test("the focus also moves when the new page has another layout", async () => {
  stubMe("guest");
  const { router } = renderApp("/app/route");
  await screen.findByRole("heading", { name: "Plan a journey" });
  await act(() => router.navigate("/t/some-token"));
  const heading = await screen.findByRole("heading", { name: "A trip shared with you" });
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
  const { user } = renderApp("/app/risk");
  expect(await screen.findByRole("heading", { level: 1, name: "This page did not load" })).toBeDefined();
  expect(screen.queryByText(/a bug in the page/)).toBeNull();

  await user.click(screen.getByRole("button", { name: "Emergency" }));
  expect(within(screen.getByRole("dialog")).getByRole("link", { name: /1122/ })).toBeDefined();
  await user.keyboard("{Escape}");

  await user.click(screen.getByRole("link", { name: "Safety Map" }));
  expect(await screen.findByRole("heading", { name: "Look at the map" })).toBeDefined();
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
  renderApp("/app/reports");
  expect((await screen.findByRole("status")).textContent).toBe("Loading the page");
  expect(screen.getByRole("link", { name: "Safety Map" })).toBeDefined();
  expect(screen.getByRole("button", { name: "Emergency" })).toBeDefined();
  slow.reports.arrive();
  expect(await screen.findByRole("heading", { name: "Read the reports" })).toBeDefined();
  expect(screen.queryByRole("status")).toBeNull();
});

test("while the next page loads, the app says so and keeps the page before it", async () => {
  stubMe("guest");
  const { user } = renderApp("/app/route");
  await screen.findByRole("heading", { name: "Plan a journey" });
  await user.click(screen.getByRole("link", { name: "Reports & Insights" }));
  expect((await screen.findByRole("status")).textContent).toBe("Loading the page");
  expect(screen.getByRole("heading", { name: "Plan a journey" })).toBeDefined();
  slow.insights.arrive();
  expect(await screen.findByRole("heading", { name: "Read the insights" })).toBeDefined();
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

test("a bug in a page file is not blamed on the internet connection, and trying again offline keeps the app open", async () => {
  stubMe("offline");
  vi.spyOn(console, "error").mockImplementation(() => {});
  const { user } = renderApp("/app/help");
  const alert = await screen.findByRole("alert");
  expect(alert.textContent).toContain("Something went wrong on this page.");
  expect(alert.textContent).not.toContain("internet");

  await user.click(screen.getByRole("button", { name: "Try again" }));
  await waitFor(() => expect(screen.getByRole("alert").textContent).toContain("We could not reach SheRoute."));
  expect(screen.getByRole("button", { name: "Emergency" })).toBeDefined();
});

test("a shared trip is hidden from search engines and its address stays private", async () => {
  stubMe("guest");
  const { router } = renderApp("/t/some-token");
  await screen.findByRole("heading", { name: "A trip shared with you" });
  const meta = (name: string) => document.querySelector(`meta[name="${name}"]`)?.getAttribute("content");
  expect(meta("robots")).toBe("noindex");
  expect(meta("referrer")).toBe("strict-origin");
  expect(document.title).not.toContain("some-token");

  await act(() => router.navigate("/app/route"));
  await screen.findByRole("heading", { name: "Plan a journey" });
  expect(meta("robots")).toBeUndefined();
});

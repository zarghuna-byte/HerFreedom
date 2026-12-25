import { readFileSync } from "node:fs";

import { screen, waitFor, within } from "@testing-library/react";
import { expect, onTestFinished, test } from "vitest";

import streets from "../../content/peshawar-streets.svg?raw";
import samples from "../../content/rumi-samples.json";
import { renderApp, stubMe } from "../../test-utils";

const OSM_COPYRIGHT = "https://www.openstreetmap.org/copyright";

async function openLandingPage() {
  stubMe("guest");
  const app = renderApp("/");
  await screen.findByRole("heading", { level: 1 });
  return { ...app, main: within(screen.getByRole("main")) };
}

const pageText = () => screen.getByRole("main").textContent!.replace(/\s+/g, " ");

test("the seven sections are in the order of the blueprint", async () => {
  const { main } = await openLandingPage();
  const headings = main.getAllByRole("heading").filter((heading) => /H[12]/.test(heading.tagName));
  expect(headings.map((heading) => heading.textContent)).toEqual([
    "Every journey deserves to feel safer.",
    "Before you go, too much is a guess",
    "How SheRoute works",
    "Tools for before, during and after a journey",
    "Meet Rumi, your guide",
    "What stays private, and what does not",
    "Your city. Your journey. More informed choices.",
  ]);
  expect(main.getAllByRole("heading", { level: 1 })).toHaveLength(1);
});

test("no heading level is skipped", async () => {
  const { main } = await openLandingPage();
  const levels = main.getAllByRole("heading").map((heading) => Number(heading.tagName[1]));
  levels.reduce((before, level) => {
    expect(level).toBeLessThanOrEqual(before + 1);
    return level;
  }, 0);
});

test("Explore SheRoute opens the app, from the first section and from the last", async () => {
  const { main, user, router } = await openLandingPage();
  const links = main.getAllByRole("link", { name: "Explore SheRoute" });
  expect(links.map((link) => link.getAttribute("href"))).toEqual(["/app", "/app"]);
  await user.click(links[0]!);
  await waitFor(() => expect(router.state.location.pathname).toBe("/app"));
});

test("How It Works goes to that section with the keyboard and takes the focus along", async () => {
  const { main, user } = await openLandingPage();
  const scrolledTo: Element[] = [];
  Element.prototype.scrollIntoView = function () {
    scrolledTo.push(this); // jsdom cannot scroll and has no such function
  };
  onTestFinished(() => void delete (Element.prototype as Partial<Element>).scrollIntoView);

  const link = main.getByRole("link", { name: "How It Works" });
  link.focus();
  await user.keyboard("{Enter}");

  const heading = main.getByRole("heading", { name: "How SheRoute works" });
  await waitFor(() => expect(scrolledTo).toHaveLength(1));
  expect(scrolledTo[0]!.contains(heading)).toBe(true);
  expect(`#${scrolledTo[0]!.id}`).toBe(link.getAttribute("href")!.replace(/^\//, ""));
  expect(document.activeElement).toBe(heading);
});

test("the first section has Rumi on the real street drawing, with its credit", async () => {
  const { main } = await openLandingPage();
  const hero = within(main.getByRole("heading", { level: 1 }).closest("section")!);
  expect(hero.getByRole("img", { name: /Rumi/ })).toBeDefined();
  expect(hero.getByRole("link", { name: "© OpenStreetMap contributors" }).getAttribute("href")).toBe(OSM_COPYRIGHT);

  const aRealStreet = streets.match(/ d="([^"]+)"/)![1]!;
  const street = [...document.querySelectorAll("path")].find((path) => path.getAttribute("d") === aRealStreet)!;
  expect(street.closest("section")!.contains(hero.getByRole("heading", { level: 1 }))).toBe(true);
  expect(street.closest("[aria-hidden=true]")).not.toBeNull(); // decoration
});

test("the seven modules have the names and addresses of the app's navigation", async () => {
  const { main, user, router } = await openLandingPage();
  const section = within(main.getByRole("heading", { name: /^Tools for before/ }).closest("section")!);
  const modules = Object.fromEntries(
    section.getAllByRole("link").map((link) => [link.textContent, link.getAttribute("href")]),
  );
  expect(modules).toEqual({
    "Command Center": "/app",
    SafeRoute: "/app/route",
    "Safety Map": "/app/map",
    "Risk Intelligence": "/app/risk",
    "Nearby Help": "/app/help",
    "Safety Check-in": "/app/check-in",
    "Community Reports": "/app/reports",
  });
  expect(pageText()).toContain("UK road-collision study. Not about Peshawar and not about harassment.");

  await user.click(section.getByRole("link", { name: "Nearby Help" }));
  await waitFor(() => expect(router.state.location.pathname).toBe("/app/help"));
});

test("what SheRoute covers today is said plainly", async () => {
  const { main } = await openLandingPage();
  const covered = main.getByRole("heading", { name: "What SheRoute covers today" }).parentElement!.parentElement!;
  const text = covered.textContent!;
  for (const fact of [
    /Peshawar/,
    /OpenStreetMap/,
    /Some are missing or wrong/,
    /lighting.*Almost never mapped/i,
    /Community reports.*Only after approval/,
    /There may be none yet, and no reports does not mean lower risk/,
    /Official incident records.*None/,
    /Alerts.*Simulated/,
    /nobody is contacted/i,
  ]) {
    expect(text).toMatch(fact);
  }
});

test("each of Rumi's questions opens its fixed answer", async () => {
  const { main, user } = await openLandingPage();
  expect(main.getByText(/^Hello, I am Rumi/)).toBeDefined();
  const [first, ...others] = samples;
  expect(main.getByText(first!.answer).closest("details")!.open).toBe(true);

  for (const { question, answer } of others) {
    const details = main.getByText(answer).closest("details")!;
    expect(details.open).toBe(false);
    await user.click(within(details).getByText(question));
    expect(details.open).toBe(true);
  }
  expect(main.getByText(first!.answer).closest("details")!.open).toBe(true); // the others leave it alone
});

test("Rumi's questions are the blueprint's five, and the answers stay short", () => {
  expect(samples.map((sample) => sample.question)).toEqual([
    "How does SafeRoute work?",
    "What does this safety score mean?",
    "Why is this route recommended?",
    "How can I report an incident?",
    "What does historical incident data mean?",
  ]);
  expect(new Set(samples.map((sample) => sample.id)).size).toBe(samples.length);
  for (const { answer } of samples) expect(answer.split(/\s+/).length).toBeLessThanOrEqual(70);
});

test("someone in danger is told to call, not to use the app", async () => {
  const report = samples.find((sample) => sample.question.includes("report an incident"))!;
  expect(report.answer).toMatch(/^If you are in danger now, call/);

  const { main, user } = await openLandingPage();
  const rumi = within(main.getByRole("heading", { name: "Meet Rumi, your guide" }).closest("section")!);
  expect(rumi.getByText(/not an emergency service/)).toBeDefined();
  await user.click(rumi.getByRole("button", { name: "See emergency numbers" }));
  expect(within(screen.getByRole("dialog")).getByRole("link", { name: /1122/ })).toBeDefined();
});

test("the privacy section names what others can see and claims nothing that is not there", async () => {
  const { main } = await openLandingPage();
  const text = main.getByRole("heading", { level: 2, name: /^What stays private/ }).closest("section")!.textContent!;
  for (const fact of [
    /OpenStreetMap.s servers.*your IP address and the area/,
    /not linked to your account/,
    /several exist close together/,
    /first of the month after approval/,
  ]) {
    expect(text).toMatch(fact);
  }
  expect(pageText()).not.toMatch(/encrypt|certified|GDPR|complian|comply|anonymous/i);
});

test("the page has no invented numbers, quotes, people or partners", async () => {
  const { main } = await openLandingPage();
  const page = screen.getByRole("main");
  expect(page.querySelector("blockquote, q, figure, img, video, iframe")).toBeNull();
  for (const image of main.getAllByRole("img")) expect(image.getAttribute("aria-label")).toMatch(/Rumi/);
  expect(pageText()).not.toMatch(/trusted by|loved by|as seen in|partner|testimonial|rated/i);

  // Every number has a source. The steps are 1 to 3, and 30 is MIN_LOCAL_REPORTS in the backend.
  const numbers = new Set(pageText().match(/\d+/g));
  expect([...numbers].sort()).toEqual(["1", "2", "3", "30"]);
});

test("nothing on the page promises safety or a result", async () => {
  await openLandingPage();
  const text = pageText();
  expect(text.match(/\bsafer\b/gi)).toHaveLength(1); // the blueprint's own headline
  expect(text).not.toMatch(/keeps? you safe|stay safe|protect|guarantee|never alone|peace of mind|24\/7|always/i);
  expect(text).not.toMatch(/Coming in this build/);
});

test("the page brings neither the map library nor the charts", () => {
  const files = import.meta.glob<string>("./*.tsx", { query: "?raw", import: "default", eager: true });
  const page = Object.entries(files).filter(([name]) => !name.includes(".test."));
  expect(page.length).toBeGreaterThan(0);
  for (const [name, source] of page) {
    expect(source, name).not.toMatch(/from ".*(leaflet|recharts|components\/maps|components\/charts)/);
  }
});

test("the streets appear by themselves only when the user has not asked for less motion", () => {
  const sheet = new CSSStyleSheet();
  sheet.replaceSync(readFileSync(`${import.meta.dirname}/Streets.css`, "utf8"));
  const moving = [...sheet.cssRules].filter((rule) => /animation|transition/.test(rule.cssText));
  expect(moving.length).toBeGreaterThan(0);
  for (const rule of moving) {
    expect((rule as CSSMediaRule).media?.mediaText).toBe("(prefers-reduced-motion: no-preference)");
  }
});

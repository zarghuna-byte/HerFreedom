import { readFileSync } from "node:fs";

import { screen, waitFor, within } from "@testing-library/react";
import { expect, onTestFinished, test } from "vitest";

import streets from "../../content/peshawar-streets.svg?raw";
import samples from "../../content/rumi-samples.json";
import { renderApp, stubMe } from "../../test-utils";
import { HERO_ROUTE } from "./Hero";

const OSM_COPYRIGHT = "https://www.openstreetmap.org/copyright";

/** jsdom cannot scroll and has no such function. Returns what the page scrolled to. */
function watchScrolling() {
  const scrolledTo: Element[] = [];
  Element.prototype.scrollIntoView = function () {
    scrolledTo.push(this);
  };
  onTestFinished(() => void delete (Element.prototype as Partial<Element>).scrollIntoView);
  return scrolledTo;
}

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
  const scrolledTo = watchScrolling();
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

test("the route in the first section follows the drawn streets to Rumi, and says nothing", async () => {
  await openLandingPage();
  const route = [...document.querySelectorAll("path")].find((path) => path.getAttribute("d") === HERO_ROUTE)!;
  const drawing = route.closest("[aria-hidden=true]")!;
  expect(drawing).not.toBeNull();
  expect(drawing.textContent!.trim()).toBe("");
  // Plum text stays readable on rose (4.76:1). On the darker berry it does not (2.34:1).
  expect(route.closest("svg")!.getAttribute("class")).toMatch(/(^| )stroke-rose( |$)/);

  type Spot = [number, number];
  const lines = [...streets.matchAll(/M(-?[\d.]+) (-?[\d.]+)l([^Mz"]+)/g)].map(([, x, y, steps]) => {
    const line: Spot[] = [[Number(x), Number(y)]];
    const moves = steps!.match(/-?[\d.]+/g)!.map(Number);
    for (let i = 0; i < moves.length; i += 2) {
      const [lastX, lastY] = line.at(-1)!;
      line.push([lastX + moves[i]!, lastY + moves[i + 1]!]);
    }
    return line;
  });
  const drawn = new Set(
    lines.flatMap((line) => line.slice(1).flatMap((spot, i) => [`${line[i]} ${spot}`, `${spot} ${line[i]}`])),
  );
  const spots = [...HERO_ROUTE.matchAll(/(\d+) (\d+)/g)].map(([, x, y]): Spot => [Number(x), Number(y)]);
  for (const [i, spot] of spots.slice(1).entries()) expect(drawn, `${spots[i]} to ${spot}`).toContain(`${spots[i]} ${spot}`);
  expect(spots.length).toBeGreaterThan(5);
  expect(spots.at(-1)).toEqual([655, 325]); // under Rumi
});

test("the streets behind the white text of the last section stay pale", async () => {
  const { main } = await openLandingPage();
  const last = main.getByRole("heading", { name: /^Your city/ }).closest("section")!.parentElement!;
  // White has 6.2:1 on berry at 45% over plum. On the full berry it has only 3.93:1.
  expect(last.querySelector("[aria-hidden=true]")!.className).toMatch(/(^| )opacity-45( |$)/);
});

test("the seven modules and Rumi have the names and addresses of the app's navigation", async () => {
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
    Rumi: "/#rumi",
  });
  expect(pageText()).toContain("UK road-collision study. Not about Peshawar and not about harassment.");

  expect(pageText()).toContain("SheRoute looks for patterns only from 30 public reports, and it may find none.");
  expect(pageText()).toContain("Rumi is a guide with prepared answers, not a person and not an emergency service.");

  const scrolledTo = watchScrolling();
  await user.click(section.getByRole("link", { name: "Rumi" }));
  const rumi = main.getByRole("heading", { name: "Meet Rumi, your guide" });
  await waitFor(() => expect(scrolledTo.at(-1)?.contains(rumi)).toBe(true));
  expect(document.activeElement).toBe(rumi);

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
    /Reminders work only while SheRoute is open/,
    /If you turn on the alert, it is a demo: no message is sent and nobody is contacted/,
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

test("Rumi's section opens the chat", async () => {
  const { main, user } = await openLandingPage();
  const button = main.getByRole("button", { name: "Ask Rumi a question" });
  await user.click(button);
  const chat = screen.getByRole("dialog", { name: "Chat with Rumi" });
  expect(chat.contains(document.activeElement)).toBe(true);
  await user.keyboard("{Escape}");
  expect(screen.queryByRole("dialog")).toBeNull();
  await waitFor(() => expect(document.activeElement).toBe(button));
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

test("the answers say no more than the services do", () => {
  const answerTo = (question: RegExp) => samples.find((sample) => question.test(sample.question))!.answer;
  const why = answerTo(/recommended/);
  expect(why).toMatch(/So another route can have more mapped walkways\./);
  expect(why).toMatch(/When routes clearly differ, SafeRoute says how, with the numbers/);
  expect(why).toMatch(/not available, it recommends the balanced route and tells you/);
  expect(answerTo(/report an incident/)).toMatch(/Harassment reports appear only when several exist nearby/);
});

test("someone in danger is told to call, not to use the app", async () => {
  const report = samples.find((sample) => sample.question.includes("report an incident"))!;
  expect(report.answer).toMatch(/^If you are in danger now, call first\. Press Emergency on this screen/);
  // The numbers come from emergency-contacts.json only.
  for (const { answer } of samples) expect(answer).not.toMatch(/\d/);

  const { main, user } = await openLandingPage();
  expect(screen.getByRole("button", { name: "Emergency" })).toBeDefined();
  const rumi = within(main.getByRole("heading", { name: "Meet Rumi, your guide" }).closest("section")!);
  expect(rumi.getByText(/not an emergency service/)).toBeDefined();
  await user.click(rumi.getByRole("button", { name: "See emergency numbers" }));
  expect(within(screen.getByRole("dialog")).getByRole("link", { name: /1122/ })).toBeDefined();
});

test("the privacy section names what others can see and claims nothing that is not there", async () => {
  const { main } = await openLandingPage();
  const text = main.getByRole("heading", { level: 2, name: /^What stays private/ }).closest("section")!.textContent!;
  for (const fact of [
    /OpenStreetMap.s servers.*your IP address, the area.*and that the request comes from SheRoute.s address/,
    /not linked to your account/,
    /several exist close together/,
    /first of the month after approval/,
    // PublicReport
    /The type of a public report, its rough area, the month, the time of day and whether a moderator checked it/,
    // KEEP_MODERATED_TEXT and KEEP_PENDING_TEXT
    /What you write.*Only moderators and whoever runs SheRoute can read it.*30 days after a moderator decides, or after 90 days if nobody does/,
    // SharedTripOut and CLOSES_AFTER
    /Your destination, your arrival time and whether you are late/,
    /If you share your location when you check in, also the last place and its time/,
    /by itself 12 hours after your arrival time/,
    // directions_url
    /directions link opens openstreetmap\.org, so that site also sees your destination/,
    // The map link of SharedTrip
    /The page of a trip link can have a link to openstreetmap\.org too, with your last place/,
    // ShareTrip
    /WhatsApp button.*WhatsApp sees the link, your IP address and, if your contact has one, the phone number, also when you do not send/,
    /Your browser finds your position, and may ask a service of its maker for it, for example Google or Apple/,
    /The browser keeps a history, and can keep map pictures of the area that you looked at/,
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

  // Every number has a source: the steps are 1 to 3, and the others are limits in the backend.
  const limits = ["12 hours after your arrival", "30 public reports", "30 days after a moderator decides", "90 days if nobody"];
  let text = pageText();
  for (const limit of limits) {
    expect(text).toContain(limit);
    text = text.replaceAll(limit, "");
  }
  expect(text.match(/\d+/g)).toEqual(["1", "2", "3"]);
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

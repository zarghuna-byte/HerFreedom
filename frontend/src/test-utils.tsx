import { focusManager } from "@tanstack/react-query";
import { act, configure, render } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createBrowserRouter, createMemoryRouter } from "react-router";
import { onTestFinished, vi } from "vitest";

import { App } from "./App";
import type { Account } from "./hooks/useMe";
import { routes } from "./routes";

// The first page of a test file can take more than a second to load on a busy computer.
configure({ asyncUtilTimeout: 5000 });

export const ACCOUNT: Account = {
  id: "account-1",
  email: "amina@example.com",
  display_name: "Amina",
  role: "user",
  route_history: false,
};

/** The hint and the error that a screen reader reads out with a field. */
export function describedBy(control: HTMLElement): string {
  const ids = control.getAttribute("aria-describedby")?.split(" ") ?? [];
  return ids.map((id) => document.getElementById(id)?.textContent).join(" ");
}

/** Coming back to the tab makes the app ask again who is signed in. */
export async function comeBackToTheTab() {
  await act(async () => void document.dispatchEvent(new Event("visibilitychange", { bubbles: true })));
}

/**
 * What a screen reader says by itself from now on: an alert that appears, and a box with `role="status"` whenever it
 * gets new words. Such a box is read as a whole. It says nothing when words only go away, or when the box is new.
 */
export function listenIn(place: HTMLElement): string[] {
  const boxes = () =>
    new Map([...place.querySelectorAll("[role=status], [role=alert]")].map((box) => [box, box.textContent]));
  const said: string[] = [];
  let before = boxes();
  const observer = new MutationObserver(() => {
    const now = boxes();
    for (const [box, words] of now)
      if (before.has(box) ? !before.get(box)!.includes(words) : box.role === "alert") said.push(words);
    before = now;
  });
  observer.observe(place, { subtree: true, childList: true, characterData: true });
  onTestFinished(() => observer.disconnect());
  return said;
}

/** Text of 200%. jsdom has no layout, so this is only for what reads the size of the text. */
export function largeText() {
  document.documentElement.style.fontSize = "32px";
  onTestFinished(() => void (document.documentElement.style.fontSize = ""));
}

/** Answers "who is signed in". Every other request fails, as it does with no network. */
export function stubMe(me: Partial<Account> | "guest" | "offline") {
  const fetchMock = vi.fn<typeof fetch>(async (url) => {
    if (url !== "/api/auth/me" || me === "offline") throw new TypeError("Failed to fetch");
    if (me !== "guest") return Response.json({ ...ACCOUNT, ...me });
    return Response.json({ detail: { code: "sign_in_required", message: "Please sign in first." } }, { status: 401 });
  });
  vi.stubGlobal("fetch", fetchMock);
  onTestFinished(() => void vi.unstubAllGlobals());
  return fetchMock;
}

/** A browser that waits with its answer about the position. `call` picks the request, the last one by default. */
export function stubGeolocation() {
  const asked = vi.fn<Geolocation["getCurrentPosition"]>();
  // jsdom has no geolocation, so there is nothing to put back afterwards.
  Object.defineProperty(navigator, "geolocation", { configurable: true, value: { getCurrentPosition: asked } });
  onTestFinished(() => void Reflect.deleteProperty(navigator, "geolocation"));
  return {
    asked,
    answer({ lat, lon }: { lat: number; lon: number }, accuracy = 20, call = -1) {
      const coords = { latitude: lat, longitude: lon, accuracy } as GeolocationCoordinates;
      asked.mock.calls.at(call)![0]({ coords, timestamp: Date.now() } as GeolocationPosition);
    },
    /** 1 is denied, 2 is unavailable, 3 is out of time. */
    fail(code: number, call = -1) {
      asked.mock.calls.at(call)![1]!({ code, message: "", PERMISSION_DENIED: 1 } as GeolocationPositionError);
    },
  };
}

/** What makes a part that failed load again. Its button "Try again" has the focus then, and goes away. */
export const WAYS_TO_LOAD_AGAIN: [string, (button: HTMLElement) => Promise<void>][] = [
  ["she presses “Try again”", (button) => userEvent.click(button)],
  [
    "the page asks again by itself",
    (button) =>
      act(async () => {
        button.focus();
        focusManager.onFocus(); // as when she comes back to the tab
      }),
  ],
];

type AppOptions = {
  width?: "phone" | "wide";
  /** The user points with a finger, not with a mouse. */
  touch?: boolean;
  /** The user has asked the device for less movement. */
  reducedMotion?: boolean;
  /** For tests of the Back button: `window.history.back()` then works as in a browser. */
  browserHistory?: boolean;
};

/** Shows the whole app at `path`. Call `stubMe` first. */
export function renderApp(
  path: string,
  { width = "wide", touch = false, reducedMotion = false, browserHistory = false }: AppOptions = {},
) {
  // jsdom has no Tailwind, so this hides what the real style sheet hides at that width.
  const style = document.createElement("style");
  document.head.append(style);
  onTestFinished(() => style.remove());

  // jsdom has no `matchMedia`. This answers each question that the app asks, and an unknown one fails the test.
  const answers: Record<string, boolean> = {
    "(pointer: coarse)": touch,
    "(prefers-reduced-motion: reduce)": reducedMotion,
  };
  const screenTurns = new EventTarget();
  window.matchMedia = (query) => {
    if (!(query in answers)) throw new Error(`test-utils.tsx has no answer to ${query}`);
    const listen = screenTurns.addEventListener.bind(screenTurns);
    const ignore = screenTurns.removeEventListener.bind(screenTurns);
    return { matches: answers[query], addEventListener: listen, removeEventListener: ignore } as MediaQueryList;
  };
  /** As when someone turns a tablet. */
  function setWidth(width: "phone" | "wide") {
    style.textContent = width === "wide" ? ".lg\\:hidden { display: none }" : ".hidden { display: none }";
    // All of them together, so no page is told that it is narrow and wide at once.
    answers["(width < 64rem)"] = width === "phone";
    answers["(min-width: 64rem)"] = width === "wide";
    answers["(min-width: 64rem) and (min-height: 680px)"] = width === "wide";
    screenTurns.dispatchEvent(new Event("change"));
  }
  setWidth(width);

  vi.spyOn(window, "scrollTo").mockImplementation(() => {}); // jsdom cannot scroll
  if (browserHistory) window.history.pushState(null, "", path);
  const router = browserHistory ? createBrowserRouter(routes) : createMemoryRouter(routes, { initialEntries: [path] });
  onTestFinished(() => router.dispose());
  return { router, setWidth, user: userEvent.setup(), ...render(<App router={router} />) };
}

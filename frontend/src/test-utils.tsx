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
  await act(async () => void window.dispatchEvent(new Event("visibilitychange")));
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

type AppOptions = {
  width?: "phone" | "wide";
  /** For tests of the Back button: `window.history.back()` then works as in a browser. */
  browserHistory?: boolean;
};

/** Shows the whole app at `path`. Call `stubMe` first. */
export function renderApp(path: string, { width = "wide", browserHistory = false }: AppOptions = {}) {
  // jsdom has no Tailwind, so this hides what the real style sheet hides at that width.
  const style = document.createElement("style");
  style.textContent = width === "wide" ? ".lg\\:hidden { display: none }" : ".hidden { display: none }";
  document.head.append(style);
  onTestFinished(() => style.remove());

  vi.spyOn(window, "scrollTo").mockImplementation(() => {}); // jsdom cannot scroll
  if (browserHistory) window.history.pushState(null, "", path);
  const router = browserHistory ? createBrowserRouter(routes) : createMemoryRouter(routes, { initialEntries: [path] });
  onTestFinished(() => router.dispose());
  return { router, user: userEvent.setup(), ...render(<App router={router} />) };
}

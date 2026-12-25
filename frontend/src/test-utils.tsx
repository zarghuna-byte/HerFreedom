import { render } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createBrowserRouter, createMemoryRouter } from "react-router";
import { onTestFinished, vi } from "vitest";

import { App } from "./App";
import type { Account } from "./hooks/useMe";
import { routes } from "./routes";

export const ACCOUNT: Account = {
  id: "account-1",
  email: "amina@example.com",
  display_name: "Amina",
  role: "user",
  route_history: false,
};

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

type AppOptions = {
  width?: "phone" | "wide";
  /** The user points with a finger, not with a mouse. */
  touch?: boolean;
  /** For tests of the Back button: `window.history.back()` then works as in a browser. */
  browserHistory?: boolean;
};

/** Shows the whole app at `path`. Call `stubMe` first. */
export function renderApp(path: string, { width = "wide", touch = false, browserHistory = false }: AppOptions = {}) {
  // jsdom has no Tailwind, so this hides what the real style sheet hides at that width.
  const style = document.createElement("style");
  document.head.append(style);
  onTestFinished(() => style.remove());

  // jsdom has no `matchMedia`. The app asks about the width below 1024 px and about touch screens.
  const answers: Record<string, boolean> = { "(pointer: coarse)": touch };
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
    answers["(width < 64rem)"] = width === "phone";
    screenTurns.dispatchEvent(new Event("change"));
  }
  setWidth(width);

  vi.spyOn(window, "scrollTo").mockImplementation(() => {}); // jsdom cannot scroll
  if (browserHistory) window.history.pushState(null, "", path);
  const router = browserHistory ? createBrowserRouter(routes) : createMemoryRouter(routes, { initialEntries: [path] });
  onTestFinished(() => router.dispose());
  return { router, setWidth, user: userEvent.setup(), ...render(<App router={router} />) };
}

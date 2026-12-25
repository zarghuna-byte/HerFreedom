import { act, render } from "@testing-library/react";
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

/** The hint and the error that a screen reader reads out with a field. */
export function describedBy(control: HTMLElement): string {
  const ids = control.getAttribute("aria-describedby")?.split(" ") ?? [];
  return ids.map((id) => document.getElementById(id)?.textContent).join(" ");
}

/** Coming back to the tab makes the app ask again who is signed in, once the last answer is a minute old. */
export async function comeBackToTheTab() {
  const clock = vi.spyOn(Date, "now").mockReturnValue(Date.now() + 61_000);
  onTestFinished(() => clock.mockRestore());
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

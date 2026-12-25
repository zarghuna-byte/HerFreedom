import { render } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createMemoryRouter } from "react-router";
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

/** Shows the whole app at `path`. Call `stubMe` first. */
export function renderApp(path: string, { width = "wide" }: { width?: "phone" | "wide" } = {}) {
  // jsdom has no Tailwind, so this hides what the real style sheet hides at that width.
  const style = document.createElement("style");
  style.textContent = width === "wide" ? ".lg\\:hidden { display: none }" : ".hidden { display: none }";
  document.head.append(style);
  onTestFinished(() => style.remove());

  vi.spyOn(window, "scrollTo").mockImplementation(() => {}); // jsdom cannot scroll
  const router = createMemoryRouter(routes, { initialEntries: [path] });
  return { router, user: userEvent.setup(), ...render(<App router={router} />) };
}

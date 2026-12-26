import { act, screen, waitFor, within } from "@testing-library/react";
import type { UserEvent } from "@testing-library/user-event";
import { expect, test, vi } from "vitest";

import { renderApp, stubMe } from "../test-utils";

// Stand-ins, so that these tests stay the same while the real pages are built.
const { Page } = vi.hoisted(() => ({
  Page: () => (
    <>
      <h1>A page</h1>
      <button>Something to do</button>
    </>
  ),
}));
vi.mock("../pages/LandingPage", () => ({ default: Page }));
vi.mock("../pages/SafeRoute", () => ({ default: Page }));
vi.mock("../pages/SharedTrip", () => ({ default: Page }));
vi.mock("../pages/Settings", () => ({ default: Page }));

const MAIN_PAGES = [
  "Command Center",
  "SafeRoute",
  "Safety Map",
  "Risk Intelligence",
  "Nearby Help",
  "Safety Check-in",
  "Community Reports",
  "Reports & Insights",
  "Settings & Privacy",
];

const names = (elements: HTMLElement[]) => elements.map((element) => element.textContent);
const navigation = () => within(screen.getByRole("navigation", { name: "Main" }));
const pageLoads = () => screen.findByRole("heading", { level: 1 });

async function tabThrough(user: UserEvent, count: number) {
  const stops: (string | null)[] = [];
  for (let stop = 0; stop < count; stop++) {
    await user.tab();
    stops.push(document.activeElement!.textContent);
  }
  return stops;
}

test("the sidebar lists the pages in order and marks the current one", async () => {
  stubMe("guest");
  renderApp("/app/route");
  await pageLoads();
  const links = navigation().getAllByRole("link");
  expect(names(links)).toEqual(MAIN_PAGES);
  expect(names(links.filter((link) => link.getAttribute("aria-current") === "page"))).toEqual(["SafeRoute"]);
});

test("a moderator also gets the moderation page, after the settings", async () => {
  stubMe({ role: "moderator" });
  renderApp("/app/route");
  await waitFor(() => expect(names(navigation().getAllByRole("link"))).toEqual([...MAIN_PAGES, "Moderation"]));
});

test("a signed-in user who is not a moderator does not get it", async () => {
  stubMe({ role: "user" });
  renderApp("/app/route");
  expect(await screen.findByRole("link", { name: "Signed in as Amina" })).toBeDefined();
  expect(names(navigation().getAllByRole("link"))).toEqual(MAIN_PAGES);
});

test("on a phone, the bar has four pages, and More has the rest", async () => {
  stubMe("guest");
  const { user } = renderApp("/app/settings", { width: "phone" });
  await pageLoads();
  expect(names(navigation().getAllByRole("link"))).toEqual(["SafeRoute", "Map", "Help", "Check-in"]);
  const more = navigation().getByRole("button", { name: "More" });
  expect(more.getAttribute("aria-current")).toBe("true"); // the current page is in there

  await user.click(more);
  const links = within(screen.getByRole("dialog", { name: "More pages" })).getAllByRole("link");
  expect(names(links)).toEqual([
    "Command Center",
    "Risk Intelligence",
    "Community Reports",
    "Reports & Insights",
    "Settings & Privacy",
  ]);
  expect(names(links.filter((link) => link.getAttribute("aria-current") === "page"))).toEqual(["Settings & Privacy"]);
});

test("choosing a page in More closes it and moves the focus to the new page", async () => {
  stubMe("guest");
  const { user, router } = renderApp("/app/route", { width: "phone" });
  await pageLoads();
  const more = navigation().getByRole("button", { name: "More" });
  expect(more.hasAttribute("aria-current")).toBe(false);
  await user.click(more);
  await user.click(screen.getByRole("link", { name: "Settings & Privacy" }));
  await waitFor(() => expect(router.state.location.pathname).toBe("/app/settings"));
  expect(screen.queryByRole("dialog")).toBeNull();
  await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("heading", { level: 1 })));
});

test("the Back button closes More, and a page chosen there is one step from the page before", async () => {
  stubMe("guest");
  const { user, router } = renderApp("/", { width: "phone", browserHistory: true });
  await pageLoads();
  await act(() => router.navigate("/app/route"));
  const pageIs = (path: string) =>
    waitFor(() => {
      expect(window.location.pathname).toBe(path);
      expect(router.state.location.pathname).toBe(path);
    });
  const openMore = async () => user.click(await screen.findByRole("button", { name: "More" }));

  await openMore();
  window.history.back();
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  await pageIs("/app/route");

  // The first time, the file of the page has to load. The second time, it is there at once.
  for (const _ of ["loads", "is there"]) {
    await openMore();
    await user.click(screen.getByRole("link", { name: "Settings & Privacy" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    await pageIs("/app/settings");
    await act(() => new Promise((resolve) => setTimeout(resolve, 20)));
    await pageIs("/app/settings");
    window.history.back();
    await pageIs("/app/route");
  }
  window.history.back();
  await pageIs("/");
});

test("choosing the current page in More only closes it", async () => {
  stubMe("guest");
  const { user, router } = renderApp("/", { width: "phone", browserHistory: true });
  await pageLoads();
  await act(() => router.navigate("/app/settings"));
  await user.click(await screen.findByRole("button", { name: "More" }));
  await user.click(screen.getByRole("link", { name: "Settings & Privacy" }));
  expect(screen.queryByRole("dialog")).toBeNull();
  await act(() => new Promise((resolve) => setTimeout(resolve, 20)));
  expect(window.location.pathname).toBe("/app/settings");
  window.history.back();
  await waitFor(() => expect(router.state.location.pathname).toBe("/"));
  expect(window.location.pathname).toBe("/");
});

test("with the keyboard on a wide screen: skip link, pages, account, Emergency, Rumi, then the page", async () => {
  stubMe("guest");
  const { user } = renderApp("/app/route");
  await pageLoads();
  await screen.findByRole("link", { name: "Sign in" });
  expect(await tabThrough(user, 15)).toEqual([
    "Skip to main content",
    "SheRoute home page",
    ...MAIN_PAGES,
    "Sign in",
    "Emergency",
    "Chat with Rumi",
    "Something to do",
  ]);
});

test("with the keyboard on a phone: skip link, account, Emergency, bar, Rumi, then the page", async () => {
  stubMe("guest");
  const { user } = renderApp("/app/route", { width: "phone" });
  await pageLoads();
  await screen.findByRole("link", { name: "Sign in" });
  expect(await tabThrough(user, 11)).toEqual([
    "Skip to main content",
    "SheRoute home page",
    "Sign in",
    "Emergency",
    "SafeRoute",
    "Map",
    "Help",
    "Check-in",
    "More",
    "Chat with Rumi",
    "Something to do",
  ]);
});

test.each(["/app/route", "/"])("the skip link on %s jumps over the navigation", async (path) => {
  stubMe("guest");
  const { user } = renderApp(path);
  await pageLoads();
  await user.tab();
  await user.keyboard("{Enter}");
  expect(document.activeElement).toBe(screen.getByRole("main"));
  expect(await tabThrough(user, 1)).toEqual(["Something to do"]);
});

test("the public pages link to the app and to signing in, without the app's navigation", async () => {
  stubMe("guest");
  renderApp("/t/some-token");
  await pageLoads();
  const header = within(screen.getByRole("banner"));
  expect(header.getByRole("link", { name: "Open app" }).getAttribute("href")).toBe("/app");
  expect((await header.findByRole("link", { name: "Sign in" })).getAttribute("href")).toBe("/sign-in");
  expect(screen.queryByRole("navigation", { name: "Main" })).toBeNull();
});

test("a signed-in user is not asked to sign in on the public pages", async () => {
  stubMe({});
  const { router } = renderApp("/app/route");
  await screen.findByRole("link", { name: "Signed in as Amina" });
  await act(() => router.navigate("/"));
  await screen.findByRole("link", { name: "Open app" });
  expect(screen.queryByRole("link", { name: "Sign in" })).toBeNull();
});

test("the sign-in link remembers the page", async () => {
  stubMe("guest");
  const { user, router } = renderApp("/app/route?to=1");
  await user.click(await screen.findByRole("link", { name: "Sign in" }));
  await waitFor(() => expect(router.state.location.pathname).toBe("/sign-in"));
  expect(router.state.location.state).toEqual({ from: "/app/route?to=1" });
});

test("going from signing in to registering keeps the page to return to", async () => {
  stubMe("guest");
  const { user, router } = renderApp("/app/route?to=1");
  await user.click(await screen.findByRole("link", { name: "Sign in" }));
  await waitFor(() => expect(router.state.location.pathname).toBe("/sign-in"));
  await act(() => router.navigate("/register", { state: router.state.location.state }));
  await user.click(await screen.findByRole("link", { name: "Sign in" }));
  await waitFor(() => expect(router.state.location.pathname).toBe("/sign-in"));
  expect(router.state.location.state).toEqual({ from: "/app/route?to=1" });
});

test("a guest who came straight to the sign-in page is not sent back to it", async () => {
  stubMe("guest");
  const { user, router } = renderApp("/register");
  await user.click(await screen.findByRole("link", { name: "Sign in" }));
  await waitFor(() => expect(router.state.location.pathname).toBe("/sign-in"));
  expect(router.state.location.state?.from).toBeUndefined();
});

test("with no network, nobody is told that they are signed out, and they can try again", async () => {
  stubMe("offline");
  const { user } = renderApp("/app/route");
  await pageLoads();
  const retry = await screen.findByRole("button", { name: "Account not loaded. Try again" });
  expect(screen.queryByRole("link", { name: "Sign in" })).toBeNull();

  stubMe({});
  await user.click(retry);
  expect(await screen.findByRole("link", { name: "Signed in as Amina" })).toBeDefined();
});

/** The account check waits until the test answers it. */
function holdAnswer() {
  let answer!: (response: Response | Error) => void;
  vi.stubGlobal("fetch", (url: string) => {
    if (url !== "/api/auth/me") throw new TypeError("Failed to fetch");
    return new Promise<Response>((resolve, reject) => {
      answer = (response) => (response instanceof Error ? reject(response) : resolve(response));
    });
  });
  return (response: Response | Error) => act(async () => answer(response));
}

test("each time “Try again” of the account fails too, this is said", async () => {
  stubMe("offline");
  const { user } = renderApp("/app/route");
  await pageLoads();
  const retry = await screen.findByRole("button", { name: "Account not loaded. Try again" });
  const status = retry.nextElementSibling!;
  expect(status.getAttribute("role")).toBe("status");
  expect(status.textContent).toBe("");
  // Each text that a screen reader can hear, also one that is there for a moment only.
  const said: (string | null)[] = [];
  const observer = new MutationObserver(() => said.push(status.textContent));
  observer.observe(status, { childList: true, characterData: true, subtree: true });

  let answer = holdAnswer();
  await user.click(retry);
  await waitFor(() => expect(retry.getAttribute("aria-busy")).toBe("true"));
  expect(said).toEqual([]); // the app has no answer yet
  await answer(new TypeError("Failed to fetch"));
  await waitFor(() => expect(said).toEqual(["Account still not loaded."]));

  // Empty while it asks. So the same words are new to a screen reader the next time.
  answer = holdAnswer();
  await user.click(retry);
  await waitFor(() => expect(said).toEqual(["Account still not loaded.", ""]));
  await answer(new TypeError("Failed to fetch"));
  await waitFor(() => expect(said).toEqual(["Account still not loaded.", "", "Account still not loaded."]));
});

test("“Try again” of the account keeps the focus while it asks, and gives it to the link that takes its place", async () => {
  stubMe("offline");
  const { user } = renderApp("/app/route");
  await pageLoads();
  const retry = await screen.findByRole("button", { name: "Account not loaded. Try again" });

  let answer = holdAnswer();
  await user.click(retry);
  await waitFor(() => expect(retry.getAttribute("aria-busy")).toBe("true"));
  expect(document.activeElement).toBe(retry);
  await answer(new TypeError("Failed to fetch"));
  await waitFor(() => expect(retry.getAttribute("aria-busy")).not.toBe("true"));
  expect(document.activeElement).toBe(retry);

  answer = holdAnswer();
  await user.click(retry);
  await answer(Response.json({ detail: { code: "sign_in_required", message: "Please sign in first." } }, { status: 401 }));
  const link = await screen.findByRole("link", { name: "Sign in" });
  await waitFor(() => expect(document.activeElement).toBe(link));
});

test("the link of the account does not take the focus from another place", async () => {
  stubMe("offline");
  const { user } = renderApp("/app/route");
  await pageLoads();
  const retry = await screen.findByRole("button", { name: "Account not loaded. Try again" });
  stubMe({});
  await user.click(retry);
  const other = screen.getByRole("button", { name: "Something to do" });
  other.focus();
  await screen.findByRole("link", { name: "Signed in as Amina" });
  await act(() => new Promise((resolve) => setTimeout(resolve, 20)));
  expect(document.activeElement).toBe(other);
});

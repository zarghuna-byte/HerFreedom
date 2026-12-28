import { act, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, expect, onTestFinished, test, vi } from "vitest";

import { never, stubServer, stubTimeLimits } from "../test-server";
import { ACCOUNT, renderApp, stubGeolocation } from "../test-utils";

// The connection is there, and nothing comes back. Every page has to say so after a while and offer to try again.

beforeEach(() => {
  // jsdom has no layout, and Leaflet needs the size of the map.
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(400);
  vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(300);
  Element.prototype.scrollIntoView = vi.fn();
  return () => vi.restoreAllMocks();
});

const main = () => within(screen.getByRole("main"));
const loading = () => main().queryAllByText(/^(Loading|Searching)/);

function stubSlowServer(...props: Parameters<typeof stubServer>) {
  const limits = stubTimeLimits();
  const server = stubServer(...props);
  return {
    server,
    /** The page has sent this and says that it loads. Then 15 seconds go by for every request on its way. */
    async waitFor(request: string) {
      await main().findByRole("heading", { level: 1 }); // the file of the page is here
      await waitFor(() => expect(server.sent.map((sent) => sent.request)).toContain(request));
      await waitFor(() => expect(loading()).not.toHaveLength(0));
      await act(async () => limits.runOutAfter(15_000));
    },
  };
}

test.each([
  { page: "Safety Check-in", path: "/app/check-in", hangs: "GET /api/trips/current" },
  { page: "Settings", path: "/app/settings", hangs: "GET /api/contacts" },
  { page: "Reports in numbers", path: "/app/insights/reports", hangs: "GET /api/insights" },
  { page: "Dashboard", path: "/app", hangs: "GET /api/dashboard/summary" },
])("$page stops loading after 15 seconds and can try again", async ({ path, hangs }) => {
  const slow = stubSlowServer(ACCOUNT, { [hangs]: never });
  renderApp(path);
  await slow.waitFor(hangs);
  await waitFor(() => expect(loading()).toHaveLength(0));
  expect(main().getAllByRole("button", { name: /^Try again/ })).not.toHaveLength(0);
});

test.each(["/app/check-in", "/app/settings"])(
  "%s: nobody can say who is signed in, and after 15 seconds she can try again",
  async (path) => {
    const slow = stubSlowServer(ACCOUNT, {
      "GET /api/auth/me": never,
      "GET /api/trips/current": () => Response.json(null),
      "GET /api/contacts": () => [],
    });
    const { user } = renderApp(path);
    await slow.waitFor("GET /api/auth/me");
    await waitFor(() => expect(loading()).toHaveLength(0));
    slow.server.answers["GET /api/auth/me"] = () => ACCOUNT;
    await user.click(main().getAllByRole("button", { name: /^Try again/ })[0]!);
    await screen.findAllByRole("link", { name: "Signed in as Amina" });
  },
);

test("the Command Center waits for two replies one after the other, and stops loading after 20 seconds", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  onTestFinished(() => void vi.useRealTimers());
  const limits = stubTimeLimits();
  const server = stubServer(ACCOUNT, { "GET /api/auth/me": never, "GET /api/dashboard/summary": never });
  const later = (ms: number) =>
    act(async () => {
      vi.setSystemTime(Date.now() + ms);
      limits.runOutAfter(ms);
    });
  const asked = () => server.sent.filter(({ request }) => request === "GET /api/dashboard/summary").length;
  const { user } = renderApp("/app");
  await main().findByRole("heading", { level: 1, name: /^Welcome/ }); // the file of the page is here
  await later(15_000);
  await waitFor(() => expect(asked()).toBe(1));
  expect(loading()).not.toHaveLength(0);
  await later(5_000);
  await waitFor(() => expect(loading()).toHaveLength(0));

  // This press asks for both at once, so both have all the time.
  await user.click(main().getAllByRole("button", { name: /^Try again/ })[0]!);
  await waitFor(() => expect(asked()).toBe(2));
  await later(14_999);
  expect(loading()).not.toHaveLength(0);
  await later(15_000);
  await waitFor(() => expect(loading()).toHaveLength(0));
  expect(asked()).toBe(2);
});

test("Nearby Help stops loading after 15 seconds, keeps her position and can try again", async () => {
  const browser = stubGeolocation();
  const directory = { services: [], note: "Checked by hand." };
  const slow = stubSlowServer(null, { "POST /api/facilities/nearby": never, "GET /api/support-directory": () => directory });
  const { user } = renderApp("/app/help");
  await user.click(await screen.findByRole("button", { name: "Use my location" }));
  act(() => browser.answer({ lat: 53.8, lon: -1.55 }));
  await slow.waitFor("POST /api/facilities/nearby");
  await waitFor(() => expect(loading()).toHaveLength(0));
  slow.server.answers["POST /api/facilities/nearby"] = () => [];
  await user.click(main().getByRole("button", { name: /^Try again/ }));
  await main().findByRole("button", { name: /^Look within 5 km/ });
});

test("the search for a place stops after 15 seconds and can try again", async () => {
  const slow = stubSlowServer(null, { "GET /api/places/search?q=saddar": never });
  const { user } = renderApp("/app/help");
  await user.type(await screen.findByRole("combobox"), "saddar");
  await slow.waitFor("GET /api/places/search?q=saddar");
  await main().findByText(/^The search did not work/);
  expect(main().getByRole("button", { name: "Search again" })).toBeDefined();
});

test("letters that she adds cancel the search before, and nothing says that it failed", async () => {
  const slow = stubSlowServer(null, {
    "GET /api/places/search?q=sadd": never,
    "GET /api/places/search?q=saddar": () => [],
  });
  const { user } = renderApp("/app/help");
  const field = await screen.findByRole("combobox");
  await user.type(field, "sadd");
  await waitFor(() => expect(slow.server.sent).toHaveLength(1));
  await user.type(field, "ar");
  await main().findByText(/^Nothing found for/);
  expect(main().queryByText(/did not work/)).toBeNull();
});

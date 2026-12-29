import { screen, waitFor, within } from "@testing-library/react";
import { beforeEach, expect, test, vi } from "vitest";

import { stubServer } from "../../test-server";
import { ACCOUNT, stubGeolocation } from "../../test-utils";

// These tests have a file of their own, because a module that starts again cannot work with the ones that did not.

const TRIP = {
  id: "trip-1",
  destination_name: "Saddar",
  destination: { lat: 53.802, lon: -1.51 },
  expected_arrival: new Date(Date.now() + 25 * 60_000).toISOString(),
  status: "active",
  share_enabled: true,
  share_location: true,
  notify_contact: false,
  contact_id: null,
  demo_notification: null,
  shared_since: new Date(Date.now() - 5 * 60_000).toISOString(),
  last_checkin_at: null,
  last_location: null,
};

beforeEach(() => localStorage.clear());

/** Opens Check-in as after a reload: every module starts again, so only what the browser has stored is left. */
async function load() {
  vi.resetModules();
  const { renderApp } = await import("../../test-utils");
  const { user, unmount } = renderApp("/app/check-in");
  await screen.findByRole("heading", { name: "Your trip to Saddar" });
  const main = () => within(screen.getByRole("main"));
  return { main, unmount, press: (name: string) => user.click(main().getByRole("button", { name })) };
}

test.each([
  { button: "Stop sharing", stored: "stop", says: "You pressed “Stop sharing”, but the link may still work." },
  { button: "Make a new link", stored: "new link", says: "You asked for a new link, but the old link may still work." },
])("$button that failed still counts after the page is loaded again", async ({ button, stored, says }) => {
  const browser = stubGeolocation();
  // "Stop sharing" has no answer here, so it does not reach the server.
  const server = stubServer(ACCOUNT, {
    "GET /api/contacts": () => [],
    "GET /api/trips/current": () => TRIP,
    "POST /api/trips/checkin": () => TRIP,
  });
  const before = await load();
  await before.press(button);
  await before.main().findByRole("alert");
  expect({ ...localStorage }).toEqual({ "sheroute.press.trip-1": stored }); // which button and which trip, nothing else
  before.unmount();

  const { main, press } = await load();
  expect(main().getByRole("alert").textContent).toContain(says);
  await press("I'm OK");
  await waitFor(() => expect(main().getByText(/Your check-in is saved/)).toBeDefined());
  expect(main().getByRole("alert").textContent).toContain(says);
  expect(browser.asked).not.toHaveBeenCalled();
  expect(server.sent.filter(({ request }) => request === "POST /api/trips/checkin")).toEqual([
    { request: "POST /api/trips/checkin", body: {} },
  ]);
});

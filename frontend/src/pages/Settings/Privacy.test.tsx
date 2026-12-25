import { act, screen } from "@testing-library/react";
import { expect, test } from "vitest";

import { stubServer } from "../../test-server";
import { ACCOUNT, renderApp } from "../../test-utils";

async function privacyText() {
  stubServer(null);
  renderApp("/app/settings");
  await screen.findByRole("heading", { name: "What SheRoute stores" });
  return document.getElementById("privacy")!.textContent!.replace(/\s+/g, " ");
}

/** The source of each fact is in the report of Task 12. When one changes in the code, it changes here too. */
test.each([
  ["the map pictures", /OpenStreetMap’s servers.*IP address.*area/],
  ["directions", /openstreetmap\.org.*destination/],
  ["the cookie", /cookie.*7 days/],
  ["trips", /30 days after/],
  ["a trip that nobody ends", /12 hours after/],
  ["route history", /last 10 routes/],
  ["the area of a report", /about 250 m/],
  ["the text of a report", /30 days after the decision, or after 90 days without one/],
  ["reports and accounts", /not linked to an account/],
  ["Rumi", /write to Rumi/],
  ["counters against abuse", /only in the server’s memory/],
  ["who runs the server", /Whoever runs the server can read/],
])("the privacy section names %s", async (_name, fact) => {
  expect(await privacyText()).toMatch(fact);
});

test("no page here makes a promise in one word", async () => {
  stubServer(null);
  const { router } = renderApp("/app/settings");
  const promises = /\b(secure|securely|security|anonymous|anonymously|private|safe|safely|encrypted)\b/i;
  await screen.findByRole("heading", { name: "What SheRoute stores" });
  expect(screen.getByRole("main").textContent).not.toMatch(promises);
  for (const path of ["/sign-in", "/register"]) {
    await act(() => router.navigate(path));
    await screen.findByLabelText("Password");
    expect(screen.getByRole("main").textContent).not.toMatch(promises);
  }
});

test("neither do the parts for a signed-in user", async () => {
  stubServer({ ...ACCOUNT, route_history: true }, { "GET /api/contacts": () => [] });
  const { user } = renderApp("/app/settings");
  await user.click(await screen.findByRole("button", { name: "Delete my account" }));
  expect(document.body.textContent!.replaceAll("Settings & Privacy", "")).not.toMatch(
    /\b(secure|securely|anonymous|private|encrypted)\b/i,
  );
});

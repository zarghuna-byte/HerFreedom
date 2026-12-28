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
  ["what the map request tells", /the request comes from SheRoute’s address/],
  ["who finds a position", /your browser finds your position, not SheRoute\. .*may ask a service of its maker, for example Google or Apple/],
  ["directions", /openstreetmap\.org.*destination/],
  ["the map link on a shared trip", /trip link shows your last place.*openstreetmap\.org too\. When somebody presses it, that site sees the place/],
  ["the WhatsApp button", /WhatsApp button opens wa\.me.*trip link.*phone number\. WhatsApp sees these.*also when you do not send/],
  ["the text message button", /“Text message” button gives the link and the number to the app/],
  ["the history of the browser", /its own history.*you opened SheRoute, where a directions link or a map link went, a trip link/],
  ["the WhatsApp button in that history", /history.*the trip link and phone number from the WhatsApp button/],
  ["a password that the browser saved", /anyone who uses this phone can sign in as you/],
  ["a downloaded copy", /A copy of your data that you downloaded stays too/],
  ["map pictures that the browser keeps", /The browser can keep map pictures for days\. They show the area that you looked at\./],
  ["messages, calls and a copied link", /Messages that you sent and calls that you made stay on this phone too, and a link that you copied can stay, even after you copy something else\./],
  ["a press on Stop sharing", /When you press “Stop sharing” or “Make a new link”, or “Make a link” again after a reply got lost, SheRoute keeps here which button that was and the ID of the trip/],
  ["how long that press is kept", /until it sees that the link is gone\. This can stay after the trip has ended, after you sign out and after you delete your account\./],
  ["the cookie", /cookie.*7 days/],
  ["a check-in and its place", /The place of a check-in is deleted when you stop sharing or the trip ends, and the last check-in when the trip ends\./],
  ["trips", /The rest is deleted 30 days after that/],
  ["the trips of a deleted account", /When you delete the account, its trips are deleted at once/],
  ["a trip that nobody ends", /12 hours after/],
  ["route history", /last 10 routes.*how many options there were/],
  ["why it keeps them, without a promise that they open again", /So that you can see what you compared\./],
  ["the area of a report", /about 250 m/],
  ["the text of a report", /30 days after the decision, or after 90 days without one/],
  ["who can read the text of a report", /Only moderators and whoever runs SheRoute can read the text\./],
  ["who may reuse a public report", /Others may download and reuse what everyone can see of a report, if they name SheRoute as the source \(licence CC BY 4\.0\)\./],
  ["copies of public reports", /Copies that others have downloaded cannot be taken back\./],
  ["reports and accounts", /not linked to an account.*So you cannot see it again or take it back\./],
  ["Rumi", /write to Rumi/],
  ["counters against abuse", /only in the server’s memory/],
  ["who runs the server", /Whoever runs the server can read and copy/],
  ["deleted data", /overwrites it in the database file.*Traces can stay.*temporary copy.*without overwriting it/],
  ["backups", /A backup made earlier still holds the data until that backup is deleted/],
])("the privacy section names %s", async (_name, fact) => {
  expect(await privacyText()).toMatch(fact);
});

test("a saved route holds the exact start, so the page does not say that her location is never stored", async () => {
  const text = await privacyText();
  expect(text).toMatch(/last 10 routes.*exact start and destination and their names.*where you were/);
  const notStored = text.slice(text.indexOf("Not stored"), text.indexOf("Kept in memory"));
  expect(notStored).toMatch(/Your location when you look for help near you/);
  expect(notStored).not.toMatch(/plan a route/);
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

import { QueryCache } from "@tanstack/react-query";
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, expect, onTestFinished, test, vi } from "vitest";

import type { Account } from "../../hooks/useMe";
import { api } from "../../services/api";
import type { components } from "../../services/api-types";
import { stubTimeLimits } from "../../test-server";
import { ACCOUNT, renderApp, stubMe } from "../../test-utils";

type ModeratorReport = components["schemas"]["ModeratorReport"];
type SameCell = components["schemas"]["SameCell"];
type Sent = { path: string; body: components["schemas"]["Decision"] };

const MODERATOR: Account = { ...ACCOUNT, id: "moderator-1", role: "moderator" };

const report = (id: string, values: Partial<ModeratorReport> = {}): ModeratorReport => ({
  id,
  category: "poor_lighting",
  cell: { lat: 34.01125, lon: 71.55625 },
  happened_on: "2026-12-14",
  time_band: "evening",
  description: `The text of ${id}`,
  supporting_text: null,
  text_removed: false,
  submitted_on: "2026-12-15",
  over_limit: false,
  status: "pending",
  verification: null,
  moderated_on: null,
  public_from: null,
  same_cell: [],
  ...values,
});

const other = (values: Partial<SameCell> = {}): SameCell => ({
  submitted_on: "2026-12-15",
  category: "street_harassment",
  month: "2026-12",
  time_band: "night",
  status: "approved",
  count: 1,
  ...values,
});

const refuse = (status: number, code: string, message: string) =>
  Response.json({ detail: { code, message } }, { status });

type Who = Partial<Account> | "guest" | "offline";
type Decide = (sent: Sent, init: RequestInit) => ModeratorReport | Response | Promise<Response>;
type Queue = (query: URLSearchParams) => { total: number; reports: ModeratorReport[] } | Response | Promise<Response>;

function openPage({
  me = MODERATOR as Who,
  queue = () => ({ total: 0, reports: [] }),
  decide = () => refuse(500, "server_error", "Something went wrong."),
}: { me?: Who; queue?: Queue; decide?: Decide } = {}) {
  let who = me;
  const asked: string[] = [];
  const sent: Sent[] = [];
  stubMe("guest"); // removes the stub after the test
  const fetchMock = vi.fn<typeof fetch>(async (input, init) => {
    const { pathname, searchParams } = new URL(String(input), "http://test");
    let answer: unknown;
    if (pathname === "/api/auth/me") {
      if (who === "offline") throw new TypeError("Failed to fetch");
      answer = who === "guest" ? undefined : { ...ACCOUNT, ...who };
    } else if (pathname === "/api/moderation/reports") {
      asked.push(searchParams.toString());
      answer = await queue(searchParams);
    } else if (pathname.startsWith("/api/moderation/reports/")) {
      sent.push({ path: pathname, body: JSON.parse(String(init!.body)) });
      answer = await decide(sent.at(-1)!, init!);
    }
    answer ??= refuse(401, "sign_in_required", "Please sign in first.");
    return answer instanceof Response ? answer : Response.json(answer);
  });
  vi.stubGlobal("fetch", fetchMock);
  const app = renderApp("/app/moderation");
  const card = async (heading: string) => within(await screen.findByRole("article", { name: heading }));
  return { ...app, asked, sent, fetchMock, card, setMe: (next: Who) => (who = next) };
}

/** A queue that forgets a report as soon as it is decided, as the server does. */
function smallQueue(...reports: ModeratorReport[]) {
  const left = new Map(reports.map((one) => [one.id, one]));
  return {
    left,
    queue: () => ({ total: left.size, reports: [...left.values()] }),
  };
}

/** A queue with two reports that loads once and then fails. */
function brokenQueue() {
  const answers = [Response.json({ total: 2, reports: [report("a"), report("b", { category: "other" })] })];
  return () => answers.pop() ?? refuse(500, "server_error", "Something went wrong.");
}

const press = (name: string | RegExp) => ({ name });
const UNVERIFIED = press("Approve as unverified");
const VERIFIED = press("Approve as verified");
const REJECT = press("Reject");

beforeEach(() => {
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(400);
  vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(300);
  Element.prototype.scrollIntoView = vi.fn();
  return () => vi.restoreAllMocks();
});

// Who may open it

test("a guest is asked to sign in, and the queue is not requested", async () => {
  const { asked, router, user } = openPage({ me: "guest" });
  const main = within(await screen.findByRole("main"));
  await user.click(await main.findByRole("link", { name: "Sign in" }));
  await waitFor(() => {
    expect(router.state.location).toMatchObject({ pathname: "/sign-in", state: { from: "/app/moderation" } });
  });
  expect(asked).toEqual([]);
});

test("someone who is not a moderator sees no queue, and it is not requested", async () => {
  const { asked } = openPage({ me: ACCOUNT });
  expect(await screen.findByText("This page is for moderators")).toBeDefined();
  expect(screen.getByRole("heading", { level: 1, name: "Moderation" })).toBeDefined();
  expect(screen.queryByRole("radiogroup")).toBeNull();
  expect(asked).toEqual([]);
});

test("the API has the last word: its refusal hides what was on the screen", async () => {
  let refused = false;
  const { card } = openPage({
    queue: () =>
      refused ? refuse(403, "not_allowed", "You are not allowed to do this.") : { total: 1, reports: [report("a")] },
    decide: () => refuse(403, "not_allowed", "You are not allowed to do this."),
  });
  const one = await card("Poor lighting");
  refused = true;
  fireEvent.click(one.getByRole("button", REJECT));
  expect(await screen.findByText("This page is for moderators")).toBeDefined();
  expect(screen.queryByText("The text of a")).toBeNull();
});

test("without an answer about the account, the page says so and can ask again", async () => {
  const { setMe, user } = openPage({ me: "offline" });
  const main = within(await screen.findByRole("main"));
  const again = await main.findByRole("button", { name: "Try again" });
  expect(main.queryByRole("link", { name: "Sign in" })).toBeNull();
  setMe(MODERATOR);
  await user.click(again);
  expect(await main.findByText("Nothing is waiting")).toBeDefined();
});

test.each<[string, () => Promise<unknown>, Who]>([
  ["the session ends", () => api.get("/api/trips", { account: ACCOUNT.id }).catch(() => {}), "guest"],
  ["another account signs in", async () => fireEvent(window, new Event("visibilitychange")), { ...ACCOUNT, id: "account-2" }],
])("when %s, the reports leave the screen and the memory", async (_, happen, next) => {
  const build = vi.spyOn(QueryCache.prototype, "build");
  vi.useFakeTimers({ toFake: ["Date"] });
  onTestFinished(() => void vi.useRealTimers());
  const secret = report("a", { description: "Two men in a white car" });
  const { card, setMe } = openPage({ queue: () => ({ total: 1, reports: [secret] }) });
  await card("Poor lighting");
  const cache = build.mock.contexts[0] as QueryCache;
  const memory = () => JSON.stringify(cache.getAll().map(({ state }) => state));
  expect(memory()).toContain("white car");
  setMe(next);
  vi.setSystemTime(Date.now() + 120_000);
  await act(happen);
  await waitFor(() => expect(screen.queryByText(/white car/)).toBeNull());
  await waitFor(() => expect(memory()).not.toContain("white car"));
  expect(screen.queryByRole("article")).toBeNull();
});

test("the next moderator does not see the last decision of the one before", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  onTestFinished(() => void vi.useRealTimers());
  const { left, queue } = smallQueue(report("a"), report("b", { category: "other" }));
  const { asked, card, setMe } = openPage({
    queue,
    decide: () => {
      left.delete("a");
      return report("a", { status: "rejected" });
    },
  });
  fireEvent.click((await card("Poor lighting")).getByRole("button", REJECT));
  await screen.findByRole("heading", { name: "Your last decision" });
  await waitFor(() => expect(asked).toHaveLength(2));
  setMe({ ...MODERATOR, id: "moderator-2" });
  vi.setSystemTime(Date.now() + 120_000);
  await act(async () => fireEvent(window, new Event("visibilitychange")));
  await waitFor(() => expect(screen.queryByText("The text of a")).toBeNull());
  expect(screen.queryByRole("heading", { name: "Your last decision" })).toBeNull();
  expect(await screen.findByText("The text of b")).toBeDefined();
});

test("after the end of the session, a failed account check does not open the queue again", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  onTestFinished(() => void vi.useRealTimers());
  const { asked, card, setMe } = openPage({ queue: () => ({ total: 1, reports: [report("a")] }) });
  await card("Poor lighting");
  await act(() => api.get("/api/trips", { account: ACCOUNT.id }).catch(() => {})); // finds that the session is over
  expect(await screen.findByText("Sign in to moderate")).toBeDefined();
  setMe("offline");
  vi.setSystemTime(Date.now() + 120_000);
  await act(async () => fireEvent(window, new Event("visibilitychange")));
  expect(await within(screen.getByRole("main")).findByRole("button", { name: "Try again" })).toBeDefined();
  expect(screen.queryByRole("radiogroup")).toBeNull();
  expect(asked).toHaveLength(1); // nobody asked for the queue after the end of the session
});

test("the reports leave the memory when the moderator goes to another page", async () => {
  const build = vi.spyOn(QueryCache.prototype, "build");
  const { card, router } = openPage({ queue: () => ({ total: 1, reports: [report("a")] }) });
  await card("Poor lighting");
  const cache = build.mock.contexts[0] as QueryCache;
  const memory = () => JSON.stringify(cache.getAll().map(({ state }) => state));
  expect(memory()).toContain("The text of a");
  await act(() => router.navigate("/app/help"));
  await waitFor(() => expect(memory()).not.toContain("The text of a"));
});

test("a failed account check does not throw away a correction", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  onTestFinished(() => void vi.useRealTimers());
  const { card, fetchMock, setMe, user } = openPage({ queue: () => ({ total: 1, reports: [report("a")] }) });
  const kind = (await card("Poor lighting")).getByRole<HTMLSelectElement>("combobox", { name: "Kind of report" });
  await user.selectOptions(kind, "street_harassment");
  setMe("offline");
  const checks = () => fetchMock.mock.calls.filter(([url]) => url === "/api/auth/me").length;
  const before = checks();
  vi.setSystemTime(Date.now() + 120_000);
  fireEvent(window, new Event("visibilitychange"));
  await waitFor(() => expect(checks()).toBe(before + 1));
  expect(await screen.findAllByText(/Account not loaded/)).not.toHaveLength(0);
  expect(kind.isConnected).toBe(true);
  expect(kind.value).toBe("street_harassment");
});

// The queue

test("the page defines both kinds of approval and asks for the right category in the first decision", async () => {
  openPage();
  const guide = (await screen.findByRole("region", { name: "Before you decide" })).textContent!;
  expect(guide).toMatch(/Approve as verified.*you checked it against a second source/);
  expect(guide).toMatch(/Approve as unverified.*without an independent check/);
  expect(guide).toMatch(/Correct the kind in your first decision/);
  expect(guide).toMatch(/Do not try to find out who sent a report/);
});

test("a report shows what a decision needs", async () => {
  const { card } = openPage({
    queue: () => ({ total: 1, reports: [report("a", { supporting_text: "Every evening\nsince October" })] }),
  });
  const one = await card("Poor lighting");
  expect(one.getByText("14 December 2026, evening")).toBeDefined();
  expect(one.getByText("15 December 2026")).toBeDefined();
  expect(one.getByText("The text of a")).toBeDefined();
  expect(one.getByText(/Every evening/).className).toContain("whitespace-pre-wrap");
  expect(one.queryByText(/over the limit/i)).toBeNull();
  expect(one.queryByText(/same square/)).toBeNull();
  for (const button of [UNVERIFIED, VERIFIED, REJECT]) expect(one.getByRole("button", button)).toBeDefined();
  fireEvent.click(one.getByRole("button", { name: /on a map/ }));
  const map = await one.findByRole("region", { name: "Map of the square of this report" }, { timeout: 5000 });
  expect(map.querySelector("path")).not.toBeNull();
});

test("when the days are erased, only the month is left, and the page says that the texts are gone", async () => {
  const erased = { submitted_on: null, happened_on: "2026-08-01", description: null, text_removed: true };
  const { card } = openPage({ queue: () => ({ total: 1, reports: [report("a", erased)] }) });
  const one = await card("Poor lighting");
  expect(one.getByText("August 2026, evening")).toBeDefined();
  expect(one.queryByText(/1 August/)).toBeNull();
  expect(one.getByText("The day is erased")).toBeDefined();
  expect(one.getByText(/The texts are erased/)).toBeDefined();
});

test("a report from a flood is marked, and keeps the order of the server", async () => {
  openPage({
    queue: () => ({ total: 2, reports: [report("a"), report("b", { category: "other", over_limit: true })] }),
  });
  const [first, last] = (await screen.findAllByRole("article")).map((item) => within(item));
  expect(first!.queryByText("Over the limit")).toBeNull();
  expect(last!.getByText("Over the limit")).toBeDefined();
  expect(last!.getByText(/can still be real/)).toBeDefined();
  const order = screen.getByText(/oldest come first/).textContent;
  expect(order).toMatch(/day is erased come after them.*“Over the limit” come last/);
});

test("the buttons of a decision say which report they are for", async () => {
  const { card } = openPage({ queue: () => ({ total: 1, reports: [report("a")] }) });
  const one = await card("Poor lighting");
  for (const button of [UNVERIFIED, VERIFIED, REJECT]) {
    const describedBy = one.getByRole("button", button).getAttribute("aria-describedby")!;
    expect(document.getElementById(describedBy)).toBe(one.getByRole("heading", { name: "Poor lighting" }));
  }
});

test("a sensitive report shows the others of its square, because planted ones could open it", async () => {
  const same_cell = [other({ count: 2 }), other({ submitted_on: null, category: "concerning_conditions", status: "pending" })];
  const { card } = openPage({
    queue: () => ({ total: 1, reports: [report("a", { category: "street_harassment", same_cell })] }),
  });
  const one = await card("Street harassment");
  const others = within(one.getByRole("list", { name: /same square/ })).getAllByRole("listitem");
  expect(others.map((item) => item.textContent)).toEqual([
    "2 reports: street harassment, December 2026, night. Approved. Sent on 15 December 2026.",
    "1 report: worrying conditions, December 2026, night. Waiting. The day is erased.",
  ]);
  expect(one.getByText(/2 others are approved/)).toBeDefined();
  expect(one.getByText(/come from one person/)).toBeDefined();
});

test("a sensitive report that is alone in its square says so", async () => {
  const { card } = openPage({ queue: () => ({ total: 1, reports: [report("a", { category: "street_harassment" })] }) });
  expect((await card("Street harassment")).getByText(/No other report about harassment/)).toBeDefined();
});

// Deciding

test.each([
  [UNVERIFIED, "approve_unverified"],
  [VERIFIED, "approve_verified"],
  [REJECT, "reject"],
] as const)("%o sends only the decision when the category is right", async (button, action) => {
  const { left, queue } = smallQueue(report("a"), report("b", { category: "other" }));
  const { asked, card, sent } = openPage({
    queue,
    decide: () => {
      left.delete("a");
      return report("a", { status: action === "reject" ? "rejected" : "approved" });
    },
  });
  fireEvent.click((await card("Poor lighting")).getByRole("button", button));
  await screen.findByRole("heading", { name: "Your last decision" });
  expect(sent).toEqual([{ path: "/api/moderation/reports/a", body: { action } }]);
  await waitFor(() => expect(asked).toHaveLength(2)); // the queue is loaded again
  expect(await screen.findByText("1 report is waiting")).toBeDefined();
});

test("a corrected category is sent, and the page then shows the decision and the id from the reply", async () => {
  const { left, queue } = smallQueue(report("a"));
  const decided = report("new-id", {
    category: "street_harassment",
    status: "approved",
    verification: "unverified",
    public_from: "2027-01-01",
    same_cell: [other({ count: 2 })],
  });
  const { card, sent, user } = openPage({
    queue,
    decide: ({ body }) => {
      left.delete("a");
      return body.action === "reject" ? { ...decided, status: "rejected", verification: null, public_from: null } : decided;
    },
  });
  const one = await card("Poor lighting");
  const kind = one.getByRole("combobox", { name: "Kind of report" });
  await user.selectOptions(kind, "street_harassment");
  expect(one.getByText(/after your decision/)).toBeDefined(); // not "no other report": the page cannot know yet
  await user.click(one.getByRole("button", UNVERIFIED));

  const heading = await screen.findByRole("heading", { name: "Your last decision" });
  expect(document.activeElement).toBe(heading);
  const result = within(screen.getByRole("region", { name: "Your last decision" }));
  expect(result.getByRole("heading", { name: "Street harassment" })).toBeDefined();
  expect(result.getByText("Approved, unverified")).toBeDefined();
  expect(result.getByText(/not before 1 January 2027/)).toBeDefined();
  expect(result.getByText(/2 others are approved/)).toBeDefined();
  expect(await screen.findByText("Nothing is waiting")).toBeDefined();

  await user.click(result.getByRole("button", REJECT)); // she changes her mind
  expect(await screen.findByText("Rejected", { selector: "article *" })).toBeDefined();
  expect(sent).toEqual([
    { path: "/api/moderation/reports/a", body: { action: "approve_unverified", category: "street_harassment" } },
    { path: "/api/moderation/reports/new-id", body: { action: "reject" } },
  ]);
});

test("a category that is changed and changed back is not sent", async () => {
  const { card, sent, user } = openPage({
    queue: () => ({ total: 1, reports: [report("a")] }),
    decide: () => report("a", { status: "rejected" }),
  });
  const one = await card("Poor lighting");
  const kind = one.getByRole("combobox", { name: "Kind of report" });
  await user.selectOptions(kind, "other");
  await user.selectOptions(kind, "poor_lighting");
  await user.click(one.getByRole("button", REJECT));
  await screen.findByRole("heading", { name: "Your last decision" });
  expect(sent[0]!.body).toEqual({ action: "reject" });
});

test("a decided report leaves the list at once, also when the queue does not load again", async () => {
  const { card, user } = openPage({
    queue: brokenQueue(),
    decide: () => report("new-id", { category: "street_harassment", status: "approved", verification: "unverified" }),
  });
  const one = await card("Poor lighting");
  await user.selectOptions(one.getByRole("combobox", { name: "Kind of report" }), "street_harassment");
  await user.click(one.getByRole("button", UNVERIFIED));
  await screen.findByRole("heading", { name: "Your last decision" });
  const list = within(screen.getByRole("region", { name: "1 report is waiting" }));
  expect((await list.findByRole("alert")).textContent).toContain("Something went wrong.");
  expect(list.getAllByRole("article")).toHaveLength(1);
  expect(list.getByText("The text of b")).toBeDefined();
});

test("a report that is gone leaves the list, also when the queue does not load again", async () => {
  const { card } = openPage({
    queue: brokenQueue(),
    decide: () => refuse(404, "not_found", "We could not find that."),
  });
  fireEvent.click((await card("Poor lighting")).getByRole("button", REJECT));
  const message = await screen.findByText(/This report is not there any more/);
  expect(document.activeElement).toBe(message); // the button that she pressed is gone
  expect(screen.queryByText("The text of a")).toBeNull();
  expect(screen.getByText("The text of b")).toBeDefined();
});

test("a report that is gone is said to be gone, and the queue is loaded again", async () => {
  const { left, queue } = smallQueue(report("a"), report("b", { category: "other" }));
  const { asked, card } = openPage({
    queue,
    decide: () => {
      left.delete("a");
      return refuse(404, "not_found", "We could not find that.");
    },
  });
  fireEvent.click((await card("Poor lighting")).getByRole("button", REJECT));
  expect((await screen.findByRole("alert")).textContent).toMatch(/is not there any more/);
  await waitFor(() => expect(screen.queryByText("The text of a")).toBeNull());
  expect(screen.getByText("The text of b")).toBeDefined();
  expect(asked).toHaveLength(2);
});

test("a decision that fails stays with its report, with the correction", async () => {
  const { card, user } = openPage({
    queue: () => ({ total: 2, reports: [report("a"), report("b", { category: "other" })] }),
    decide: () => Promise.reject(new TypeError("Failed to fetch")),
  });
  const one = await card("Poor lighting");
  await user.selectOptions(one.getByRole("combobox", { name: "Kind of report" }), "street_harassment");
  await user.click(one.getByRole("button", VERIFIED));
  expect((await one.findByRole("alert")).textContent).toMatch(/could not reach SheRoute.*may not be saved/s);
  expect(one.getByRole<HTMLSelectElement>("combobox").value).toBe("street_harassment");
  expect((await card("Something else")).queryByRole("alert")).toBeNull();
});

test("a server that never answers gets 20 seconds, and then the queue is loaded again", async () => {
  const limits = stubTimeLimits();
  const { asked, card, sent } = openPage({
    queue: () => ({ total: 1, reports: [report("a")] }),
    decide: (_, { signal }) =>
      new Promise((_, reject) => signal?.addEventListener("abort", () => reject(signal.reason))),
  });
  const one = await card("Poor lighting");
  fireEvent.click(one.getByRole("button", REJECT));
  await waitFor(() => expect(sent).toHaveLength(1));
  await act(async () => limits.runOutAfter(19_999));
  expect(one.queryByRole("alert")).toBeNull();
  expect(asked).toHaveLength(1);
  await act(async () => limits.runOutAfter(20_000));
  expect((await one.findByRole("alert")).textContent).toMatch(/could not reach SheRoute.*may not be saved. Try again/s);
  await waitFor(() => expect(asked).toHaveLength(2));
  expect(one.getByRole("alert")).toBeDefined(); // the report still waits, so she can try again
});

test("when the reply is lost but the report has left the list, the page says so", async () => {
  const { left, queue } = smallQueue(report("a"), report("b", { category: "other" }));
  const { card } = openPage({
    queue,
    decide: () => {
      left.delete("a");
      return Promise.reject(new TypeError("Failed to fetch"));
    },
  });
  fireEvent.click((await card("Poor lighting")).getByRole("button", REJECT));
  const message = await screen.findByText(/has left the list, so your decision may be saved/);
  expect(screen.queryByText("The text of a")).toBeNull();
  expect(message.textContent).toMatch(/under “Approved” or “Rejected”/);
  expect(message.getAttribute("role")).toBe("alert");
  expect(document.activeElement).toBe(message);
  fireEvent.click(screen.getByRole("radio", { name: "Rejected" }));
  expect(screen.queryByText(/has left the list/)).toBeNull();
});

test("when the login page of a Wi-Fi network answers, nobody knows whether the decision is saved", async () => {
  const { left, queue } = smallQueue(report("a"), report("b", { category: "other" }));
  const { asked, card } = openPage({
    queue,
    decide: () => new Response("<h1>Sign in to the Wi-Fi</h1>", { headers: { "Content-Type": "text/html" } }),
  });
  const one = await card("Poor lighting");
  fireEvent.click(one.getByRole("button", REJECT));
  expect((await one.findByRole("alert")).textContent).toMatch(/did not answer as expected.*may not be saved. Try again/);
  await waitFor(() => expect(asked).toHaveLength(2)); // the queue is loaded again
  left.delete("a");
  fireEvent.click(one.getByRole("button", REJECT));
  expect(await screen.findByText(/has left the list, so your decision may be saved/)).toBeDefined();
});

test("after a refused decision, a report that leaves the list is not said to be decided", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  onTestFinished(() => void vi.useRealTimers());
  const { left, queue } = smallQueue(report("a"), report("b", { category: "other" }));
  const { asked, card } = openPage({ queue, decide: () => refuse(429, "rate_limited", "Too many requests.") });
  const one = await card("Poor lighting");
  fireEvent.click(one.getByRole("button", REJECT));
  expect((await one.findByRole("alert")).textContent).toMatch(/Your decision is not saved. Too many requests/);
  left.delete("a"); // a colleague has decided
  vi.setSystemTime(Date.now() + 120_000);
  await act(async () => fireEvent(window, new Event("visibilitychange")));
  await waitFor(() => expect(asked).toHaveLength(2));
  await waitFor(() => expect(screen.queryByText("The text of a")).toBeNull());
  expect(screen.queryByText(/has left the list/)).toBeNull();
});

test("the words about a lost reply do not take the focus from another report", async () => {
  let arrive!: (reply: Response) => void;
  const second = report("b", { category: "other" });
  const { asked, card } = openPage({
    queue: () =>
      asked.length === 1
        ? { total: 2, reports: [report("a"), second] }
        : new Promise<Response>((resolve) => (arrive = resolve)),
    decide: () => Promise.reject(new TypeError("Failed to fetch")),
  });
  fireEvent.click((await card("Poor lighting")).getByRole("button", REJECT));
  await waitFor(() => expect(asked).toHaveLength(2));
  const kind = (await card("Something else")).getByRole("combobox", { name: "Kind of report" });
  kind.focus();
  await act(async () => arrive(Response.json({ total: 1, reports: [second] })));
  expect(await screen.findByText(/has left the list/)).toBeDefined();
  expect(document.activeElement).toBe(kind);
});

test("while one decision is on its way, no other can start", async () => {
  let arrive!: (reply: Response) => void;
  const { card, sent } = openPage({
    queue: () => ({ total: 2, reports: [report("a"), report("b", { category: "other" })] }),
    decide: () => new Promise<Response>((resolve) => (arrive = resolve)),
  });
  const one = await card("Poor lighting");
  fireEvent.click(one.getByRole("button", VERIFIED));
  await waitFor(() => expect(sent).toHaveLength(1));
  expect(one.getByRole("button", VERIFIED).getAttribute("aria-busy")).toBe("true");
  fireEvent.click(one.getByRole("button", VERIFIED));
  fireEvent.click(one.getByRole("button", REJECT));
  fireEvent.click((await card("Something else")).getByRole("button", REJECT));
  expect(one.getByRole<HTMLSelectElement>("combobox").disabled).toBe(true);
  await act(async () => arrive(Response.json(report("a", { status: "approved", verification: "verified" }))));
  await screen.findByRole("heading", { name: "Your last decision" });
  expect(sent).toHaveLength(1);
});

// Other lists and more pages

test("decided reports can be looked up", async () => {
  const { asked, card, user } = openPage({
    queue: (query) =>
      query.get("status") === "approved"
        ? { total: 1, reports: [report("z", { status: "approved", verification: "verified" })] }
        : { total: 0, reports: [] },
  });
  await screen.findByText("Nothing is waiting");
  await user.click(screen.getByRole("radio", { name: "Approved" }));
  expect((await card("Poor lighting")).getByText("Approved, verified")).toBeDefined();
  expect(asked.at(-1)).toBe("status=approved&limit=50&offset=0");
});

test("a long queue has pages, and a page that empties leads to the one before", async () => {
  let total = 51;
  const { asked, card, user } = openPage({
    queue: (query) => {
      const offset = Number(query.get("offset"));
      return { total, reports: offset < total ? [report(`r${offset}`, { category: offset ? "other" : "poor_lighting" })] : [] };
    },
    decide: () => {
      total = 50;
      return report("r50", { category: "other", status: "rejected" });
    },
  });
  await card("Poor lighting");
  await user.click(screen.getByRole("button", { name: "Next page" }));
  const last = await card("Something else");
  expect(screen.getByText("Page 2 of 2")).toBeDefined();
  expect(document.activeElement).toBe(screen.getByRole("heading", { name: "51 reports are waiting" }));
  await user.click(last.getByRole("button", REJECT));
  await card("Poor lighting"); // back on the first page
  expect(asked.at(-1)).toBe("status=pending&limit=50&offset=0");
  expect(screen.queryByText(/^Page/)).toBeNull();
});

test("a queue that does not load can be loaded again", async () => {
  let works = false;
  const { card, user } = openPage({
    queue: () => (works ? { total: 1, reports: [report("a")] } : Promise.reject(new TypeError("Failed to fetch"))),
  });
  const main = within(await screen.findByRole("main"));
  expect((await main.findByRole("alert")).textContent).toContain("We could not reach SheRoute.");
  works = true;
  await user.click(main.getByRole("button", { name: "Try again" }));
  await card("Poor lighting");
});

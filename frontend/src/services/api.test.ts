import { readFileSync } from "node:fs";

import { afterEach, expect, onTestFinished, test, vi } from "vitest";

import { stubTimeLimits } from "../test-server";
import { ACCOUNT } from "../test-utils";
import { api, ApiError, setShownAccount } from "./api";

function answerWith(response: Response) {
  const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(response);
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

async function errorFrom(request: Promise<unknown>): Promise<ApiError> {
  const error = await request.then(
    () => undefined,
    (reason: unknown) => reason,
  );
  expect(error).toBeInstanceOf(ApiError);
  return error as ApiError;
}

afterEach(() => {
  vi.unstubAllGlobals();
  setShownAccount(null);
});

test("get returns the JSON body and sends cookies to the same origin only", async () => {
  const fetchMock = answerWith(Response.json({ status: "ok" }));
  expect(await api.get<{ status: string }>("/api/health")).toEqual({ status: "ok" });
  const [url, init] = fetchMock.mock.calls[0]!;
  expect(url).toBe("/api/health");
  expect(init).toMatchObject({ method: "GET", credentials: "same-origin" });
  expect(init!.body).toBeUndefined();
});

test("a request can go without cookies", async () => {
  const fetchMock = answerWith(Response.json({}));
  await api.post("/api/reports", {}, { credentials: "omit" });
  expect(fetchMock.mock.calls[0]![1]!.credentials).toBe("omit");
});

// Whose request it is

/** What the request says about whose it is, or null when it says nothing. */
async function sentFor(send: () => Promise<unknown>) {
  const fetchMock = answerWith(Response.json({}));
  await send();
  return new Headers(fetchMock.mock.calls[0]![1]!.headers).get("X-SheRoute-Account");
}

/** What such a path answers or changes belongs to one person. `api.ts` has the start of each one in its own list. */
const PERSONAL = [
  "/api/account/preferences",
  "/api/account/password",
  "/api/account/export",
  "/api/account",
  "/api/moderation/reports",
  "/api/moderation/reports/{report_id}",
  "/api/contacts",
  "/api/contacts/{contact_id}",
  "/api/trips/start",
  "/api/trips/checkin",
  "/api/trips/complete",
  "/api/trips/cancel",
  "/api/trips/share",
  "/api/trips/stop-sharing",
  "/api/trips/current",
  "/api/trips",
  "/api/trips/{trip_id}",
  "/api/routes/recent",
  "/api/dashboard/summary",
];
/** The same for everyone, or not about a person. Nothing in such a request says whose it is. */
const FOR_EVERYONE = [
  "/api/health",
  "/api/auth/register",
  "/api/auth/login",
  "/api/auth/logout",
  "/api/auth/me",
  "/api/places/search",
  "/api/facilities/nearby",
  "/api/facilities/{facility_id}",
  "/api/emergency-contacts",
  "/api/support-directory",
  "/api/alert-service",
  "/api/reports",
  "/api/map/incidents",
  "/api/map/hotspots",
  "/api/map/layers",
  "/api/map/facilities",
  "/api/map/collisions",
  "/api/map/area-summary",
  "/api/shared-trips/{token}",
  "/api/routes/compare", // SafeRoute adds the account itself when the answer is saved for her
  "/api/models/metrics",
  "/api/models/hotspots",
  "/api/models/anomalies",
  "/api/models/casualties",
  "/api/models/explore",
  "/api/models/predict/severity",
  "/api/research/harassment",
  "/api/research/transport-safety",
  "/api/chatbot/message",
  "/api/insights",
  "/api/insights/reports.csv",
];
const EVERY_PATH = [
  ...readFileSync(`${import.meta.dirname}/api-types.ts`, "utf8").matchAll(/^ {4}"(\/api\/.*)": \{$/gm),
].map(([, path]) => path!);

// A new path is in neither list, so this fails until somebody has decided whether it belongs to one person.
test("every path of the API is in exactly one of the two lists", () => {
  expect([...PERSONAL, ...FOR_EVERYONE].sort()).toEqual(EVERY_PATH.sort());
});

test.each(FOR_EVERYONE)("%s never says whose request it is", async (path) => {
  setShownAccount(ACCOUNT);
  expect(await sentFor(() => api.get(path))).toBeNull();
  expect(await sentFor(() => api.post(path, { a: 1 }))).toBeNull();
});

test.each(PERSONAL)("%s says whose request it is", async (path) => {
  setShownAccount(ACCOUNT);
  expect(await sentFor(() => api.post(path, { a: 1 }))).toBe(ACCOUNT.id);
  expect(await sentFor(() => api.get(path, { account: "account-2" }))).toBe("account-2");
});

// It can ask again after the page has changed, and then the page is not the one that its answer is for.
test.each(PERSONAL)("a query for %s cannot leave out whose it is", async (path) => {
  setShownAccount(ACCOUNT);
  const fetchMock = answerWith(Response.json({}));
  await expect(api.get(path)).rejects.toThrow("account");
  expect(fetchMock).not.toHaveBeenCalled();
});

test("a guest's page says nothing about whose it is", async () => {
  expect(await sentFor(() => api.post("/api/trips/checkin", {}))).toBeNull();
});

test("a query of a page that knows nobody says nothing, also when the page has changed since", async () => {
  setShownAccount(ACCOUNT);
  expect(await sentFor(() => api.get("/api/dashboard/summary", { account: null }))).toBeNull();
});

test("a request that was meant for one account stays for that account", async () => {
  setShownAccount({ ...ACCOUNT, id: "account-2" });
  expect(await sentFor(() => api.post("/api/trips/checkin", {}, { account: ACCOUNT.id }))).toBe(ACCOUNT.id);
});

test.each([
  ["post", "POST"],
  ["put", "PUT"],
  ["patch", "PATCH"],
  ["del", "DELETE"],
] as const)("%s sends a JSON body", async (name, method) => {
  const fetchMock = answerWith(Response.json({}));
  await api[name]("/api/account", { password: "secret" });
  const init = fetchMock.mock.calls[0]![1]!;
  expect(init.method).toBe(method);
  expect(init.body).toBe('{"password":"secret"}');
  expect(new Headers(init.headers).get("Content-Type")).toBe("application/json");
});

test("a reply without a body gives undefined", async () => {
  answerWith(new Response(null, { status: 204 }));
  expect(await api.post("/api/auth/logout")).toBeUndefined();
});

test("an error reply becomes an ApiError with the code, message and status", async () => {
  answerWith(
    Response.json({ detail: { code: "outside_area", message: "Choose a place in Leeds." } }, { status: 422 }),
  );
  const error = await errorFrom(api.post("/api/routes/compare", {}));
  expect(error).toMatchObject({ code: "outside_area", message: "Choose a place in Leeds.", status: 422 });
});

test("a code that this version does not know becomes server_error and keeps the message", async () => {
  answerWith(Response.json({ detail: { code: "brand_new", message: "Please choose a later time." } }, { status: 409 }));
  const error = await errorFrom(api.post("/api/trips/start", {}));
  expect(error).toMatchObject({ code: "server_error", message: "Please choose a later time.", status: 409 });
});

test.each([
  ["a web page", "<html>Bad gateway</html>", 502],
  ["an empty body", "", 500],
  ["another JSON shape", '{"detail":"Internal error in worker 7"}', 500],
  ["JSON null", "null", 503],
  ["a page in place of the data", "<html>Sign in to this Wi-Fi</html>", 200],
])("%s becomes a plain message", async (_name, body, status) => {
  answerWith(new Response(body, { status }));
  const error = await errorFrom(api.get("/api/health"));
  expect(error).toMatchObject({ code: "server_error", status });
  expect(error.message).toBe("SheRoute did not answer as expected. Please try again in a few minutes.");
});

test("a network failure throws ApiError with code offline", async () => {
  vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("Failed to fetch")));
  const error = await errorFrom(api.get("/api/health"));
  expect(error).toMatchObject({ code: "offline", status: 0 });
  expect(error.message).toBe("We could not reach SheRoute. Check your internet connection and try again.");
});

test("a connection lost during the reply is also offline", async () => {
  const body = new ReadableStream({
    start: (stream) => stream.error(new TypeError("network error")),
  });
  answerWith(new Response(body));
  expect((await errorFrom(api.get("/api/health"))).code).toBe("offline");
});

test("a request that the page cancels is not reported as offline", async () => {
  const controller = new AbortController();
  vi.stubGlobal(
    "fetch",
    vi.fn((_url: string, init: RequestInit) => {
      init.signal!.throwIfAborted();
      return Promise.resolve(Response.json({}));
    }),
  );
  controller.abort();
  await expect(api.get("/api/places/search?q=ab", { signal: controller.signal })).rejects.toMatchObject({
    name: "AbortError",
  });
});

test("a request that takes too long is an ApiError", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(
      (_url: string, init: RequestInit) =>
        new Promise((_resolve, reject) => {
          init.signal!.addEventListener("abort", () => reject(init.signal!.reason));
        }),
    ),
  );
  const error = await errorFrom(api.get("/api/places/search?q=ab", { signal: AbortSignal.timeout(5) }));
  expect(error).toMatchObject({ code: "offline", status: 0 });
});

/** The browser has the request and the server never answers. Gives the signal that ended up in the request. */
function hang() {
  const fetchMock = vi.fn<typeof fetch>(
    (_url, init) =>
      new Promise((_resolve, reject) => {
        const { signal } = init!;
        signal?.addEventListener("abort", () => reject(signal.reason as Error));
      }),
  );
  vi.stubGlobal("fetch", fetchMock);
  return () => fetchMock.mock.calls.at(-1)![1]!.signal!;
}

test.each([
  ["a request without options", () => api.get("/api/places/search?q=ab")],
  // As a query of a page does. It can only cancel the request, and does not know how long it takes.
  ["one that the page can cancel", () => api.get("/api/insights", { signal: new AbortController().signal })],
])("%s ends after 15 seconds, also in a browser without AbortSignal.any", async (_, send) => {
  const { any } = AbortSignal;
  Object.assign(AbortSignal, { any: undefined });
  onTestFinished(() => void Object.assign(AbortSignal, { any }));
  const limits = stubTimeLimits();
  hang();
  const error = errorFrom(send());
  limits.runOutAfter(15_000);
  expect(await error).toMatchObject({ code: "offline", status: 0 });
});

test("a request that goes on after the tab is closed has the same limit while the tab is open", async () => {
  const limits = stubTimeLimits();
  hang();
  const error = errorFrom(api.post("/api/auth/logout", undefined, { keepalive: true }));
  const init = vi.mocked(window.fetch).mock.calls[0]![1]!;
  expect(init.keepalive).toBe(true);
  expect(init.signal!.aborted).toBe(false);
  limits.runOutAfter(15_000);
  expect(init.signal!.aborted).toBe(true);
  expect(await error).toMatchObject({ code: "offline", status: 0 });
});

/** The reply starts, and the rest comes with the function that this gives back, or not at all. */
function startReply() {
  let body!: ReadableStreamDefaultController<Uint8Array>;
  vi.stubGlobal("fetch", (_url: string, { signal }: RequestInit) => {
    signal?.addEventListener("abort", () => body.error(signal.reason));
    return Promise.resolve(new Response(new ReadableStream<Uint8Array>({ start: (stream) => void (body = stream) })));
  });
  return (rest: string) => {
    body.enqueue(new TextEncoder().encode(rest));
    body.close();
  };
}

test("the limit is also for a reply that starts and then stops", async () => {
  const limits = stubTimeLimits();
  startReply();
  const error = errorFrom(api.get("/api/insights"));
  await Promise.resolve();
  limits.runOutAfter(15_000);
  expect(await error).toMatchObject({ code: "offline", status: 0 });
});

test("a request with a longer limit of its own keeps it", async () => {
  const limits = stubTimeLimits();
  const sent = hang();
  const { signal } = new AbortController();
  const error = errorFrom(api.get("/api/map/hotspots", { signal, limit: AbortSignal.timeout(45_000) }));
  limits.runOutAfter(44_000);
  expect(sent().aborted).toBe(false);
  limits.runOutAfter(45_000);
  expect(await error).toMatchObject({ code: "offline", status: 0 });
});

test("a large reply that does not start ends after 15 seconds", async () => {
  const limits = stubTimeLimits();
  hang();
  const error = errorFrom(api.get("/api/map/layers", { isLarge: true }));
  limits.runOutAfter(15_000);
  expect(await error).toMatchObject({ code: "offline", status: 0 });
});

test("a large reply that has started gets 45 seconds, because a slow network can take 27 for it", async () => {
  const limits = stubTimeLimits();
  const bringRest = startReply();
  const reply = api.get("/api/map/layers", { isLarge: true });
  await new Promise((resolve) => setTimeout(resolve)); // it has started
  limits.runOutAfter(44_999);
  bringRest('{"walkways": []}');
  expect(await reply).toEqual({ walkways: [] });

  startReply();
  const error = errorFrom(api.get("/api/map/layers", { isLarge: true }));
  await new Promise((resolve) => setTimeout(resolve));
  limits.runOutAfter(45_000);
  expect(await error).toMatchObject({ code: "offline", status: 0 });
});

test("a request that the page cancels stays cancelled, also when its time is over a moment later", async () => {
  const limits = stubTimeLimits();
  hang();
  const page = new AbortController();
  const request = api.get("/api/places/search?q=ab", { signal: page.signal });
  page.abort();
  limits.runOutAfter(15_000);
  await expect(request).rejects.toMatchObject({ name: "AbortError" });
});

test("a limit that is over after the reply does nothing", async () => {
  const limits = stubTimeLimits();
  const fetchMock = answerWith(Response.json({ status: "ok" }));
  expect(await api.get("/api/health")).toEqual({ status: "ok" });
  limits.runOutAfter(15_000);
  expect(fetchMock.mock.calls[0]![1]!.signal!.aborted).toBe(false);
});

const CSV = "\ufeffcategory,month\r\npoor_lighting,2026-11\r\n";
const csvReply = (init?: ResponseInit) =>
  new Response(CSV, { headers: { "Content-Type": "text/csv; charset=utf-8" }, ...init });

test("file returns the bytes as the server sent them", async () => {
  const fetchMock = answerWith(csvReply());
  const file = await api.file("/api/insights/reports.csv", "text/csv");
  // With the mark at the start, which Excel needs and which reading the reply as text removes.
  expect([...new Uint8Array(await file.arrayBuffer())]).toEqual([...new TextEncoder().encode(CSV)]);
  const [url, init] = fetchMock.mock.calls[0]!;
  expect(url).toBe("/api/insights/reports.csv");
  expect(init).toMatchObject({ method: "GET", credentials: "same-origin" });
});

test("the type of a file can have capitals", async () => {
  answerWith(csvReply({ headers: { "Content-Type": "Text/CSV; Charset=UTF-8" } }));
  expect((await api.file("/api/insights/reports.csv", "text/csv")).size).toBeGreaterThan(0);
});

test.each([
  ["a web page", "text/html", "<html>Sign in to this Wi-Fi</html>"],
  ["JSON", "application/json", '{"status":"ok"}'],
  ["an empty body", "text/csv", ""],
])("file does not take %s for the file", async (_name, type, body) => {
  answerWith(new Response(body, { headers: { "Content-Type": type } }));
  const error = await errorFrom(api.file("/api/insights/reports.csv", "text/csv"));
  expect(error).toMatchObject({ code: "server_error", status: 200 });
  expect(error.message).toBe("SheRoute did not answer as expected. Please try again in a few minutes.");
});

test("file gives the message of the server when it fails", async () => {
  const detail = { code: "server_error", message: "Something went wrong on our side." };
  answerWith(Response.json({ detail }, { status: 500 }));
  expect(await errorFrom(api.file("/api/insights/reports.csv", "text/csv"))).toMatchObject({ ...detail, status: 500 });
  // A file type does not make an error a file.
  answerWith(csvReply({ status: 502, headers: { "Content-Type": "text/csv" } }));
  expect(await errorFrom(api.file("/api/insights/reports.csv", "text/csv"))).toMatchObject({ status: 502 });
});

test("a connection lost during a file is offline, and no half file comes back", async () => {
  const body = new ReadableStream({
    start: (stream) => {
      stream.enqueue(new TextEncoder().encode("category,"));
      stream.error(new TypeError("network error"));
    },
  });
  answerWith(new Response(body, { headers: { "Content-Type": "text/csv" } }));
  expect((await errorFrom(api.file("/api/insights/reports.csv", "text/csv"))).code).toBe("offline");
});

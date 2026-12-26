import { readFileSync } from "node:fs";

import { afterEach, expect, test, vi } from "vitest";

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
  "/api/trips/share",
  "/api/trips/stop-sharing",
  "/api/trips/current",
  "/api/trips",
  "/api/trips/{trip_id}",
  "/api/routes/recent",
  "/api/dashboard/summary",
];
const EVERY_PATH = [
  ...readFileSync(`${import.meta.dirname}/api-types.ts`, "utf8").matchAll(/^ {4}"(\/api\/.*)": \{$/gm),
].map(([, path]) => path!);

test("the list of personal paths has only paths that exist", () => {
  expect(EVERY_PATH.length).toBeGreaterThan(PERSONAL.length);
  expect(PERSONAL.filter((path) => !EVERY_PATH.includes(path))).toEqual([]);
});

// A new path is in no list, so this fails until somebody has decided whether it belongs to one person.
test.each(EVERY_PATH)("%s says whose request it is only when it is personal", async (path) => {
  setShownAccount(ACCOUNT);
  const expected = PERSONAL.includes(path) ? ACCOUNT.id : null;
  expect(await sentFor(() => api.get(path))).toBe(expected);
  expect(await sentFor(() => api.post(path, { a: 1 }))).toBe(expected);
});

test("a guest's page says nothing about whose it is", async () => {
  expect(await sentFor(() => api.get("/api/trips/current"))).toBeNull();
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
    Response.json({ detail: { code: "outside_area", message: "Choose a place in Peshawar." } }, { status: 422 }),
  );
  const error = await errorFrom(api.post("/api/routes/compare", {}));
  expect(error).toMatchObject({ code: "outside_area", message: "Choose a place in Peshawar.", status: 422 });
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

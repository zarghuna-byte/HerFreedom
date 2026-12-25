import { afterEach, expect, test, vi } from "vitest";

import { api, ApiError } from "./api";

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

test.each([
  ["post", "POST"],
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

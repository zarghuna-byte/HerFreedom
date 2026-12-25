/** Every call to the backend goes through here, so every failure is an `ApiError`. */

import { noteServerTime } from "./clock";

const SERVER_CODES = [
  "invalid_input",
  "not_found",
  "sign_in_required",
  "not_allowed",
  "bad_origin",
  "rate_limited",
  "too_busy",
  "outside_area",
  "no_road_nearby",
  "no_route",
  "same_place",
  "trip_active",
  "location_sharing_off",
  "results_missing",
  "server_error",
] as const;

/** `offline` is set here when there is no reply. The backend never sends it. */
export type ErrorCode = (typeof SERVER_CODES)[number] | "offline";

/** The message is plain English and can be shown to the user as it is. */
export class ApiError extends Error {
  readonly code: ErrorCode;
  /** The HTTP status, or 0 when there was no reply. */
  readonly status: number;

  constructor(code: ErrorCode, message: string, status: number, options?: ErrorOptions) {
    super(message, options);
    this.name = "ApiError";
    this.code = code;
    this.status = status;
  }
}

/** There was no reply, or none that says what happened. What was asked for may be done all the same. */
export const isUnclear = (error: ApiError | null) => error?.code === "offline" || error?.code === "server_error";

/** For a request that somebody waits for: without a reply it ends after this time, as if there was no network. */
export const timeLimit = () => AbortSignal.timeout(15_000);

const signInRequiredListeners = new Set<(sentAt: number) => void>();

/**
 * Runs `listener` when a request shows that nobody is signed in any more. `sentAt` is when that request
 * started. Returns the function that stops it.
 */
export function onSignInRequired(listener: (sentAt: number) => void): () => void {
  signInRequiredListeners.add(listener);
  return () => void signInRequiredListeners.delete(listener);
}

/** Here the same code means a wrong password, or is the answer that `useMe` asked for. */
const EXPECT_SIGN_IN_REQUIRED = ["/api/auth/login", "/api/auth/me"];

type Options = { signal?: AbortSignal };

async function request<T>(method: string, path: string, body: unknown, { signal }: Options = {}): Promise<T> {
  const init: RequestInit = { method, signal, credentials: "same-origin" };
  if (body !== undefined) {
    init.headers = { "Content-Type": "application/json" };
    init.body = JSON.stringify(body);
  }

  const sentAt = Date.now();
  let response: Response;
  let text: string;
  try {
    response = await fetch(path, init);
    noteServerTime(response.headers);
    text = await response.text();
  } catch (error) {
    // The page cancelled the request itself. Running out of time is a failure like any other.
    if (signal?.aborted && signal.reason?.name !== "TimeoutError") throw error;
    throw new ApiError("offline", "We could not reach SheRoute. Check your internet connection and try again.", 0);
  }

  if (response.ok && text === "") return undefined as T;
  const data = parseJson(text);
  if (response.ok && data !== undefined) return data as T;

  const detail = (data as { detail?: { code?: unknown; message?: unknown } } | null | undefined)?.detail;
  if (typeof detail?.code === "string" && typeof detail.message === "string") {
    // A code that this version does not know can come from a newer backend.
    const code = SERVER_CODES.find((known) => known === detail.code) ?? "server_error";
    if (code === "sign_in_required" && !EXPECT_SIGN_IN_REQUIRED.includes(path)) {
      for (const listener of signInRequiredListeners) listener(sentAt);
    }
    throw new ApiError(code, detail.message, response.status);
  }
  // Not our error shape, so something between the browser and the API answered.
  throw new ApiError(
    "server_error",
    "SheRoute did not answer as expected. Please try again in a few minutes.",
    response.status,
  );
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

/** `T` is the reply type, usually `components["schemas"][...]` from `api-types.ts`. */
export const api = {
  get: <T = unknown>(path: string, options?: Options) => request<T>("GET", path, undefined, options),
  post: <T = unknown>(path: string, body?: unknown, options?: Options) => request<T>("POST", path, body, options),
  put: <T = unknown>(path: string, body?: unknown, options?: Options) => request<T>("PUT", path, body, options),
  patch: <T = unknown>(path: string, body?: unknown, options?: Options) => request<T>("PATCH", path, body, options),
  del: <T = unknown>(path: string, body?: unknown, options?: Options) => request<T>("DELETE", path, body, options),
};

/** Every call to the backend goes through here, so every failure is an `ApiError`. */

import type { components } from "./api-types";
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
  "account_changed",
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

/** Without a reply, a request ends after this time, as if there was no network. */
export const TIME_LIMIT_MS = 15_000;
export const timeLimit = (ms = TIME_LIMIT_MS) => AbortSignal.timeout(ms);
/**
 * For what the server has to work on, and for a large reply. The slowest mobile networks take up to 27 seconds for
 * 100 kB, and a shorter limit would stop such a reply each time, however often she tries.
 */
export const LONG_LIMIT_MS = 45_000;

/**
 * A signal that ends with the first of these. `AbortSignal.any` does it too, but not in a browser from before 2024.
 * `letGo` takes some of them out again.
 */
function firstOf(signals: AbortSignal[]) {
  const first = new AbortController();
  const end = () => first.abort(signals.find(({ aborted }) => aborted)!.reason);
  if (signals.some(({ aborted }) => aborted)) end();
  for (const signal of signals) signal.addEventListener("abort", end);
  const letGo = (some: AbortSignal[]) => some.forEach((signal) => signal.removeEventListener("abort", end));
  return { signal: first.signal, letGo };
}

/**
 * What belongs to one person. Such a request says for which account it is, and the server refuses it when another one
 * is signed in. No other request says who she is: a community report must not lead to a person.
 */
const PERSONAL = [
  "/api/account",
  "/api/contacts",
  "/api/trips",
  "/api/routes/recent",
  "/api/dashboard/summary",
  "/api/moderation",
];

type Account = components["schemas"]["Account"];
let shown: Account | null = null;

/** The account that the page shows, and null for a guest. `useAccountChecks` keeps this up to date. */
export const shownAccount = () => shown;
export const setShownAccount = (account: Account | null) => void (shown = account);

type SessionListener = (
  code: "sign_in_required" | "account_changed",
  sentAt: number,
  request: string,
  account: string | undefined,
) => void;
const sessionListeners = new Set<SessionListener>();

/**
 * Runs `listener` when a request shows that nobody is signed in any more, or that another account is. `sentAt` is when
 * that request started, `request` is what it was, such as "POST /api/trips/share", and `account` is the id that it said
 * to be for. Returns the function that stops it.
 */
export function onSessionChange(listener: SessionListener): () => void {
  sessionListeners.add(listener);
  return () => void sessionListeners.delete(listener);
}

/** Here the same code means a wrong password, or is the answer that `useMe` asked for. */
const EXPECT_SIGN_IN_REQUIRED = ["/api/auth/login", "/api/auth/me"];

/** For a page that has its own time limit. Not the words for a lost connection. */
export const TOO_LATE = "SheRoute did not answer in time. Please try again.";

type Options = {
  /** Cancels the request, because the page does not need the reply any more. The usual time limit stays. */
  signal?: AbortSignal;
  /** For a request that can take longer: it ends with this signal, and not after the usual time. */
  limit?: AbortSignal;
  /** For a large reply: it has to start within the usual time, and can then take `LONG_LIMIT_MS` in all. */
  isLarge?: boolean;
  /** Sends the request without the session cookie, so nothing in it tells who is signed in. */
  credentials?: "omit";
  /** The browser sends the request also when the tab is closed in the meantime. */
  keepalive?: boolean;
  /**
   * The id of the account that the request is for. A query for personal data must give the one that is in its key: it
   * can ask again after the page has changed. A press has it by itself: that of the page when it goes out. A press that
   * waits for its turn gives it too, and so does a path that is personal only sometimes. `null` is for a query of a
   * page that knows nobody: its request does not say whose it is.
   */
  account?: string | null;
};

type RequestOptions = Options & {
  /** The page wants a file of this type, such as "text/csv". Then every other reply is a failure. */
  fileType?: string;
};

async function request<T>(method: string, path: string, body: unknown, options: RequestOptions = {}): Promise<T> {
  const { credentials = "same-origin", keepalive, fileType } = options;
  const isPersonal = PERSONAL.some((start) => path.startsWith(start));
  if (isPersonal && method === "GET" && options.account === undefined) {
    throw new Error(`Say for which account this is: ${path}`);
  }
  const account = options.account === undefined && isPersonal ? shown?.id : options.account;
  const { isLarge, limit = timeLimit(isLarge ? LONG_LIMIT_MS : TIME_LIMIT_MS) } = options;
  const untilItStarts = isLarge ? [timeLimit()] : [];
  const signals = [...(options.signal ? [options.signal] : []), limit, ...untilItStarts];
  const { signal, letGo } = firstOf(signals);
  const headers = new Headers();
  if (account) headers.set("X-SheRoute-Account", account);
  const init: RequestInit = { method, signal, credentials, keepalive, headers };
  if (body !== undefined) {
    headers.set("Content-Type", "application/json");
    init.body = JSON.stringify(body);
  }

  const sentAt = Date.now();
  let response: Response;
  let text: string;
  try {
    response = await fetch(path, init);
    letGo(untilItStarts);
    noteServerTime(response.headers);
    if (fileType && response.ok && response.headers.get("Content-Type")?.toLowerCase().startsWith(fileType)) {
      const file = await response.blob();
      if (file.size > 0) return file as T;
      text = "";
    } else text = await response.text();
  } catch (error) {
    // The page cancelled the request itself. Running out of time is a failure like any other.
    if (signal.aborted && signal.reason?.name !== "TimeoutError") throw error;
    throw new ApiError("offline", "We could not reach SheRoute. Check your internet connection and try again.", 0);
  } finally {
    letGo(signals);
  }

  const isAnswer = response.ok && !fileType;
  if (isAnswer && text === "") return undefined as T;
  const data = parseJson(text);
  if (isAnswer && data !== undefined) return data as T;

  const detail = (data as { detail?: { code?: unknown; message?: unknown } } | null | undefined)?.detail;
  if (typeof detail?.code === "string" && typeof detail.message === "string") {
    // A code that this version does not know can come from a newer backend.
    const code = SERVER_CODES.find((known) => known === detail.code) ?? "server_error";
    if (code === "account_changed" || (code === "sign_in_required" && !EXPECT_SIGN_IN_REQUIRED.includes(path))) {
      for (const listener of sessionListeners) listener(code, sentAt, `${method} ${path}`, account ?? undefined);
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
  /** A file such as "text/csv", with the bytes as the server sent them. */
  file: (path: string, type: string, options?: Options) =>
    request<Blob>("GET", path, undefined, { ...options, fileType: type }),
};

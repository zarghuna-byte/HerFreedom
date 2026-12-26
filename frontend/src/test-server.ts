import { onTestFinished, vi } from "vitest";

import type { Account } from "./hooks/useMe";

type Answer = (body: never) => unknown;

/** An error in the shape that the backend uses. */
export function failure(status: number, code: string, message: string): Response {
  return Response.json({ detail: { code, message } }, { status });
}

/** An answer that never comes, as on a connection that hangs. The request ends only when the page stops it. */
export const never = () => new Promise<never>(() => {});

export const signInRequired = () => failure(401, "sign_in_required", "Please sign in first.");
const accountChanged = () =>
  failure(
    409,
    "account_changed",
    "Another account is signed in on this device now. To go on with your own, please sign in again.",
  );

/**
 * Stands in for the backend in the test of a page. `account` is who has a session: a test changes it when a
 * session starts or ends. `answers` holds the other replies, for example `{ "GET /api/contacts": () => [] }`.
 * An answer without a value is a 204, and a request without an answer fails as it does with no network.
 */
export function stubServer(account: Account | null, answers: Record<string, Answer> = {}) {
  const server = {
    account,
    /** The check of who is signed in fails. */
    offline: false,
    answers,
    /** Every request except the check of who is signed in. */
    sent: [] as { request: string; body: unknown }[],
  };

  vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
    const request = `${init?.method ?? "GET"} ${url}`;
    if (request === "GET /api/auth/me" && !server.answers[request]) {
      if (server.offline) throw new TypeError("Failed to fetch");
      return server.account ? Response.json(server.account) : signInRequired();
    }
    const body = init?.body === undefined ? undefined : JSON.parse(init.body as string);
    server.sent.push({ request, body });
    const isFor = new Headers(init?.headers).get("X-SheRoute-Account");
    if (isFor !== null && server.account && isFor !== server.account.id) return accountChanged();
    const answer = server.answers[request];
    if (!answer) throw new TypeError("Failed to fetch");
    const cancelled = () =>
      new Promise((_, reject) => init?.signal?.addEventListener("abort", () => reject(init.signal!.reason)));
    const reply = await Promise.race([answer(body as never), cancelled()]);
    if (reply instanceof Response) return reply;
    return reply === undefined ? new Response(null, { status: 204 }) : Response.json(reply);
  });
  onTestFinished(() => void vi.unstubAllGlobals());
  return server;
}

/** The time limit of a request ends when the test says so. */
export function stubTimeLimits() {
  const limits: { ms: number; controller: AbortController }[] = [];
  const timeout = vi.spyOn(AbortSignal, "timeout").mockImplementation((ms) => {
    limits.push({ ms, controller: new AbortController() });
    return limits.at(-1)!.controller.signal;
  });
  onTestFinished(() => timeout.mockRestore());
  const end = (limit: (typeof limits)[number]) => limit.controller.abort(new DOMException("Too late", "TimeoutError"));
  return {
    /** The one that started last. */
    runOut: () => end(limits.at(-1)!),
    /** Every limit that is over after this time. */
    runOutAfter: (ms: number) => limits.filter((limit) => limit.ms <= ms).forEach(end),
  };
}

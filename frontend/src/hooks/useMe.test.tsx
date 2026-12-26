import { onlineManager, QueryClientProvider, useQuery } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { MemoryRouter, useNavigate } from "react-router";
import { expect, onTestFinished, test, vi } from "vitest";

import { api } from "../services/api";
import { createQueryClient } from "../services/query-client";
import { ACCOUNT, stubMe } from "../test-utils";
import { type Account, changeAccount, checkAccount, useAccountChecks, useMe } from "./useMe";

const OTHER: Account = { ...ACCOUNT, id: "account-2", display_name: "Zara" };

/** `useAlso` stands for a page that loads something as well. */
function renderMe(useAlso: () => unknown = () => undefined) {
  const client = createQueryClient();
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>
      <MemoryRouter>{children}</MemoryRouter>
    </QueryClientProvider>
  );
  const useApp = () => {
    useAccountChecks();
    useAlso();
    return { me: useMe(), navigate: useNavigate() };
  };
  const { result } = renderHook(useApp, { wrapper });
  const statusIs = (status: string) => waitFor(() => expect(result.current.me.status).toBe(status));
  const keys = () =>
    client
      .getQueryCache()
      .getAll()
      .map((query) => query.queryKey);
  return { client, keys, statusIs, me: () => result.current.me, go: (to: string) => result.current.navigate(to) };
}

/** Every request except the question who is signed in gets this answer. */
function stubOthers(me: Parameters<typeof stubMe>[0], answer: () => Response | Promise<Response>) {
  const asksMe = stubMe(me);
  const others = vi.fn<typeof fetch>(async () => answer());
  vi.stubGlobal("fetch", ((url, init) => (url === "/api/auth/me" ? asksMe : others)(url, init)) as typeof fetch);
  return others;
}

/** Long enough for anything that would still happen. */
const settle = () => act(() => new Promise((resolve) => setTimeout(resolve, 50)));

/** A reply that arrives when the test says so. */
function lateReply() {
  let arrive!: (response: Response) => void;
  const reply = new Promise<Response>((resolve) => (arrive = resolve));
  return { arrive, reply };
}

const signInRequired = () =>
  Response.json({ detail: { code: "sign_in_required", message: "Please sign in first." } }, { status: 401 });

test("a signed-in user gets her account", async () => {
  stubMe({});
  const { me } = renderMe();
  expect(me()).toEqual({ status: "loading", account: null });
  await waitFor(() => expect(me()).toEqual({ status: "signed-in", account: ACCOUNT }));
});

test("401 means guest, not an error", async () => {
  stubMe("guest");
  const { me } = renderMe();
  await waitFor(() => expect(me()).toEqual({ status: "guest", account: null }));
});

test("no network does not look like being signed out, and can be tried again", async () => {
  stubMe("offline");
  const { me, statusIs } = renderMe();
  await statusIs("unavailable");
  const failed = me();
  if (failed.status !== "unavailable") throw new Error("unreachable");
  expect(failed.error.code).toBe("offline");

  stubMe({});
  act(failed.retry);
  await statusIs("signed-in");
});

test("losing the network later does not look like being signed in, until the network is back", async () => {
  stubMe({});
  const { client, me, statusIs } = renderMe();
  await statusIs("signed-in");
  stubMe("offline");
  await act(() => client.refetchQueries());
  await statusIs("unavailable");
  expect(me().account).toBeNull();

  stubMe({});
  await act(() => client.refetchQueries());
  await statusIs("signed-in");
});

test("the question is still asked when the browser says it is offline", async () => {
  stubMe("guest");
  onlineManager.setOnline(false);
  onTestFinished(() => onlineManager.setOnline(true));
  await renderMe().statusIs("guest");
});

test("opening a page asks again once the answer is a minute old", async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  onTestFinished(() => void vi.useRealTimers());
  stubMe({});
  const { go, me, statusIs } = renderMe();
  await statusIs("signed-in");

  const ended = stubMe("guest"); // her session ended
  await act(() => go("/app/map"));
  expect(ended).not.toHaveBeenCalled();
  expect(me().status).toBe("signed-in");

  await act(() => vi.advanceTimersByTimeAsync(61_000));
  await act(() => go("/app/route"));
  await statusIs("guest");
  expect(ended).toHaveBeenCalledTimes(1);
});

test("a check that gets no answer changes nothing, and the next page asks at once", async () => {
  stubMe("guest");
  const { client, go, me, statusIs } = renderMe();
  await statusIs("guest");
  stubMe("offline"); // she has just signed in, and the reply got lost
  await act(() => checkAccount(client));
  await settle();
  expect(me().status).toBe("guest");
  stubMe({});
  await act(() => go("/app/map"));
  await statusIs("signed-in");
});

test("opening a page asks again after a failed check", async () => {
  stubMe({});
  const { client, go, statusIs } = renderMe();
  await statusIs("signed-in");
  stubMe("offline");
  await act(() => client.refetchQueries());
  await statusIs("unavailable");
  stubMe({});
  await act(() => go("/app/map"));
  await statusIs("signed-in");
});

test("any other request that needs an account shows that the session has ended", async () => {
  stubOthers({}, signInRequired);
  const { client, keys, statusIs } = renderMe();
  await statusIs("signed-in");
  client.setQueryData(["trips", ACCOUNT.id], ["her trip"]);
  await act(() => expect(api.post("/api/trips")).rejects.toThrow("Please sign in first."));
  await statusIs("guest");
  expect(keys()).toEqual([["me"]]);
});

test("a wrong password on the sign-in page changes nothing", async () => {
  stubOthers({}, signInRequired);
  const { client, me, statusIs } = renderMe();
  await statusIs("signed-in");
  client.setQueryData(["places"], ["a place"]);
  await act(() => expect(api.post("/api/auth/login", {})).rejects.toThrow());
  expect(me().status).toBe("signed-in");
  expect(client.getQueryData(["places"])).toEqual(["a place"]);
});

test("a late answer from before she signed in does not sign her out", async () => {
  const { arrive, reply } = lateReply();
  stubOthers("guest", () => reply);
  const { client, me, statusIs } = renderMe();
  await statusIs("guest");
  const late = api.get("/api/trips", { account: ACCOUNT.id });
  await new Promise((resolve) => setTimeout(resolve, 5));
  act(() => changeAccount(client, ACCOUNT));
  await statusIs("signed-in");
  arrive(signInRequired());
  await act(() => expect(late).rejects.toThrow());
  await settle();
  expect(me().status).toBe("signed-in");
});

test("a guest on a page that needs an account does not start an endless row of requests", async () => {
  const others = stubOthers("guest", signInRequired);
  const queryFn = () => api.get("/api/trips", { account: ACCOUNT.id });
  const { statusIs } = renderMe(() => useQuery({ queryKey: ["trips"], queryFn }));
  await statusIs("guest");
  await settle();
  expect(others.mock.calls.length).toBeLessThanOrEqual(2);
});

test.each<[string, Account | null]>([
  ["signing out", null],
  ["another person signing in", OTHER],
  ["a new password", ACCOUNT],
])("%s leaves nothing behind from before", async (_, account) => {
  stubMe({});
  const { client, keys, me, statusIs } = renderMe();
  await statusIs("signed-in");
  client.setQueryData(["trips", ACCOUNT.id], ["her trip"]);
  client.setQueryData(["trips"], ["a key without the account"]);
  let cancelled = false;
  const slow = client.fetchQuery({
    queryKey: ["contacts", ACCOUNT.id],
    queryFn: ({ signal }) => new Promise((_, reject) => signal.addEventListener("abort", () => ((cancelled = true), reject()))),
  });
  slow.catch(() => {});

  act(() => changeAccount(client, account));
  expect(cancelled).toBe(true);
  expect(keys()).toEqual([["me"]]);
  await waitFor(() => expect(me().account).toEqual(account));
});

test("an answer about the person before does not undo a change of account", async () => {
  const { arrive, reply } = lateReply();
  vi.stubGlobal("fetch", () => reply);
  onTestFinished(() => void vi.unstubAllGlobals());
  const { client, me, statusIs } = renderMe();
  act(() => changeAccount(client, ACCOUNT));
  await statusIs("signed-in");
  arrive(signInRequired());
  await settle();
  expect(me().status).toBe("signed-in");
});

test("someone else signing in in another tab also leaves nothing behind", async () => {
  stubMe({});
  const { client, keys, me, statusIs } = renderMe();
  await statusIs("signed-in");
  client.setQueryData(["trips", ACCOUNT.id], ["her trip"]);
  stubMe(OTHER);
  await act(() => client.refetchQueries({ queryKey: ["me"] }));
  await waitFor(() => expect(me().account).toEqual(OTHER));
  expect(keys()).toEqual([["me"]]);
});

test("a finished request does not keep her data, and one that still runs goes on", async () => {
  stubMe({});
  const { client, statusIs } = renderMe();
  await statusIs("signed-in");
  const send = (answer: Promise<string>) =>
    client.getMutationCache().build(client, { mutationFn: () => answer }).execute(undefined);
  const { arrive, reply } = lateReply();
  await send(Promise.resolve("+923012345678"));
  const running = send(reply.then(() => "done"));
  act(() => changeAccount(client, null));
  expect(client.getMutationCache().getAll().map(({ state }) => state.status)).toEqual(["pending"]);
  arrive(new Response());
  expect(await running).toBe("done");
});

test("coming back to the tab asks again at once, because someone else can have signed in elsewhere", async () => {
  stubMe({});
  const { me, statusIs } = renderMe();
  await statusIs("signed-in");
  stubMe(OTHER);
  await act(async () => void window.dispatchEvent(new Event("visibilitychange")));
  await waitFor(() => expect(me().account).toEqual(OTHER));
});

test("the same person after another check keeps what was loaded", async () => {
  stubMe({});
  const { client, statusIs } = renderMe();
  await statusIs("signed-in");
  client.setQueryData(["trips", ACCOUNT.id], ["her trip"]);
  await act(() => client.refetchQueries({ queryKey: ["me"] }));
  expect(client.getQueryData(["trips", ACCOUNT.id])).toEqual(["her trip"]);
});

test("after a change of account, the page loads its public data again, but not the data of the person before", async () => {
  const asked: string[] = [];
  const usePage = () => {
    const { account } = useMe();
    const load = (name: string) => async () => (asked.push(name), name);
    useQuery({ queryKey: ["places"], queryFn: load("places") });
    useQuery({ queryKey: ["trips", account?.id], queryFn: load(`trips of ${account?.id}`), enabled: account !== null });
  };
  stubMe({});
  const { client, statusIs } = renderMe(usePage);
  await statusIs("signed-in");
  await waitFor(() => expect(asked).toEqual(["places", "trips of account-1"]));
  act(() => changeAccount(client, OTHER));
  await waitFor(() => expect(asked).toHaveLength(4));
  expect(asked.slice(2).sort()).toEqual(["places", "trips of account-2"]);
  expect(client.getQueryData(["trips", ACCOUNT.id])).toBeUndefined();
  act(() => changeAccount(client, OTHER)); // a new password
  await waitFor(() => expect(asked).toHaveLength(6));
  expect(asked.slice(4).sort()).toEqual(["places", "trips of account-2"]);
});

test("when the session ends, a form behind public data stays on the screen", async () => {
  stubOthers({}, signInRequired);
  const shown: unknown[] = [];
  const load = vi.fn(() => new Promise<string[]>(() => {})).mockResolvedValueOnce(["Saddar"]); // slow if asked again
  const usePage = () => {
    const areas = useQuery({ queryKey: ["areas"], queryFn: load, meta: { public: true } });
    shown.push(areas.data);
  };
  const { client, statusIs } = renderMe(usePage);
  await statusIs("signed-in");
  await waitFor(() => expect(shown.at(-1)).toEqual(["Saddar"]));
  client.setQueryData(["trips", ACCOUNT.id], ["her trip"]);
  shown.length = 0;

  await act(() => expect(api.post("/api/reports")).rejects.toThrow());
  await statusIs("guest");
  await settle();
  expect(shown).not.toContain(undefined);
  expect(client.getQueryData(["trips", ACCOUNT.id])).toBeUndefined();
});

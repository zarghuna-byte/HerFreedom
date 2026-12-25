import { onlineManager, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { expect, onTestFinished, test } from "vitest";

import { createQueryClient } from "../services/query-client";
import { ACCOUNT, stubMe } from "../test-utils";
import { useMe } from "./useMe";

function renderMe() {
  const client = createQueryClient();
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  return { client, ...renderHook(() => useMe(), { wrapper }) };
}

test("a signed-in user gets her account", async () => {
  stubMe({});
  const { result } = renderMe();
  expect(result.current).toEqual({ status: "loading", account: null });
  await waitFor(() => expect(result.current).toEqual({ status: "signed-in", account: ACCOUNT }));
});

test("401 means guest, not an error", async () => {
  stubMe("guest");
  const { result } = renderMe();
  await waitFor(() => expect(result.current).toEqual({ status: "guest", account: null }));
});

test("no network does not look like being signed out, and can be tried again", async () => {
  stubMe("offline");
  const { result } = renderMe();
  await waitFor(() => expect(result.current.status).toBe("unavailable"));
  if (result.current.status !== "unavailable") throw new Error("unreachable");
  expect(result.current.error.code).toBe("offline");

  stubMe({});
  act(result.current.retry);
  await waitFor(() => expect(result.current.status).toBe("signed-in"));
});

test("losing the network later keeps the user signed in", async () => {
  stubMe({});
  const { client, result } = renderMe();
  await waitFor(() => expect(result.current.status).toBe("signed-in"));
  const fetchMock = stubMe("offline");
  await act(() => client.refetchQueries());
  expect(fetchMock).toHaveBeenCalled();
  expect(result.current).toEqual({ status: "signed-in", account: ACCOUNT });
});

test("the question is still asked when the browser says it is offline", async () => {
  stubMe("guest");
  onlineManager.setOnline(false);
  onTestFinished(() => onlineManager.setOnline(true));
  const { result } = renderMe();
  await waitFor(() => expect(result.current.status).toBe("guest"));
});

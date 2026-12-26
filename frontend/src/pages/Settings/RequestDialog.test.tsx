import { act, screen, waitFor, within } from "@testing-library/react";
import { expect, test, vi } from "vitest";

import { failure, stubServer, stubTimeLimits } from "../../test-server";
import { ACCOUNT, renderApp } from "../../test-utils";

// Stand-ins, so that these tests stay the same while the other pages are built.
vi.mock("../NearbyHelp", () => ({ default: () => <h1>Find help</h1> }));

type User = ReturnType<typeof renderApp>["user"];
type Server = ReturnType<typeof stubServer>;
const SANA = { id: "c1", name: "Sana", phone: null };
const dialog = () => within(screen.getByRole("dialog"));

/** Each dialog that sends a request: how it opens, its two buttons, and what it says. */
const DIALOGS = [
  {
    request: "DELETE /api/account",
    open: async (user: User) => {
      await user.click(await screen.findByRole("button", { name: "Delete my account" }));
      await user.type(dialog().getByLabelText("Password"), "made-up password");
    },
    send: "Delete account",
    leave: "Keep my account",
    running: "Deleting…",
    unclear: "Your account may already be deleted.",
  },
  {
    request: "DELETE /api/contacts/c1",
    open: async (user: User) => {
      await user.click(await screen.findByRole("button", { name: "Delete Sana" }));
      await waitFor(() => expect(dialog().queryByText("Checking if you have an open trip")).toBeNull());
    },
    send: "Delete contact",
    leave: "Keep contact",
    running: "Deleting…",
    unclear: "The contact may already be deleted.",
  },
  {
    request: "PATCH /api/account/preferences",
    open: async (user: User) => {
      await user.click(await screen.findByRole("checkbox", { name: "Keep my recent routes" }));
    },
    send: "Turn off and delete",
    leave: "Keep it on",
    running: "Turning off and deleting…",
    unclear: "Your saved routes may already be deleted.",
  },
  {
    request: "POST /api/contacts",
    open: async (user: User) => {
      await user.click(await screen.findByRole("button", { name: "Add a contact" }));
      await user.type(dialog().getByLabelText("Name"), "Zara");
    },
    send: "Save contact",
    leave: "Cancel",
    running: "Saving…",
    unclear: "The contact may already be saved. Look at your list before you try again.",
  },
];

/** Opens Settings from another page, so that there is a page to go back to. */
async function sendFrom({ request, open, send }: (typeof DIALOGS)[number], answer: (server: Server) => unknown) {
  const server: Server = stubServer(
    { ...ACCOUNT, route_history: true },
    { "GET /api/contacts": () => [SANA], "GET /api/trips/current": () => null, [request]: () => answer(server) },
  );
  const app = renderApp("/app/help");
  await screen.findByRole("heading", { name: "Find help" });
  await act(() => app.router.navigate("/app/settings"));
  await open(app.user);
  await app.user.click(dialog().getByRole("button", { name: send }));
  return app;
}

type Running = { leave: string; running: string };

async function expectNothingCloses({ router, user }: ReturnType<typeof renderApp>, { leave, running }: Running) {
  expect(dialog().getByRole("status").textContent).toBe(running);
  expect(dialog().getByRole("button", { name: running })).toBeDefined();
  const keep = dialog().getByRole("button", { name: leave });
  await user.click(dialog().getByRole("button", { name: "Close" }));
  await user.keyboard("{Escape}");
  await act(async () => void (await router.navigate(-1)));
  await user.click(keep);
  expect(router.state.location.pathname).toBe("/app/settings");
  expect(dialog().getByRole("status").textContent).toBe(running);
  expect(keep.getAttribute("aria-disabled")).toBe("true");
  expect(document.activeElement).toBe(keep); // so it is not `disabled`, which would drop the focus
}

test.each(DIALOGS)("while $request runs, nothing closes the dialog, and it says what happens", async (one) => {
  let arrive!: (reply: Response) => void;
  const app = await sendFrom(one, () => new Promise((resolve) => (arrive = resolve)));
  const { router, user } = app;
  await expectNothingCloses(app, one);

  await act(async () => arrive(failure(429, "rate_limited", "Please wait a little.")));
  expect(await dialog().findByText("Please wait a little.")).toBeDefined(); // nothing has happened, so no "may"
  expect(dialog().getByRole("status").textContent).toBe("");
  expect(dialog().getByRole("button", { name: one.send })).toBeDefined();
  await user.click(dialog().getByRole("button", { name: one.leave }));
  expect(screen.queryByRole("dialog")).toBeNull();
  await act(async () => void (await router.navigate(-1)));
  await waitFor(() => expect(router.state.location.pathname).toBe("/app/help"));
});

test.each(DIALOGS)("when $request gets no reply in time, the dialog says what may have happened", async (one) => {
  const limits = stubTimeLimits();
  const { user } = await sendFrom(one, () => new Promise(() => {}));
  await act(async () => limits.runOut());
  await waitFor(() => expect(document.activeElement!.textContent).toContain(one.unclear));
  expect(document.activeElement!.textContent).toContain("We could not reach SheRoute.");
  await user.click(dialog().getByRole("button", { name: one.leave }));
  expect(screen.queryByRole("dialog")).toBeNull();
});

test("a contact that was saved although the reply was lost is in the list", async () => {
  await sendFrom(DIALOGS[3]!, (server) => {
    server.answers["GET /api/contacts"] = () => [SANA, { id: "c2", name: "Zara", phone: null }];
    throw new TypeError("Failed to fetch");
  });
  expect(await screen.findByText("Zara", { selector: "p" })).toBeDefined();
});

test("when the check of the trip gets no reply, the contact can still be deleted", async () => {
  const limits = stubTimeLimits();
  const server = stubServer(ACCOUNT, {
    "GET /api/contacts": () => [SANA],
    "GET /api/trips/current": () => new Promise(() => {}),
    "DELETE /api/contacts/c1": () => undefined,
  });
  const { user } = renderApp("/app/settings");
  await user.click(await screen.findByRole("button", { name: "Delete Sana" }));
  await act(async () => limits.runOut());
  expect(await dialog().findByText(/We could not check if you have an open trip link/)).toBeDefined();
  await user.click(dialog().getByRole("button", { name: "Delete contact" }));
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(server.sent.map(({ request }) => request)).toContain("DELETE /api/contacts/c1");
});

test("while sharing is being stopped, nothing closes the dialog, so she cannot miss that it did not stop", async () => {
  const limits = stubTimeLimits();
  const server = stubServer(ACCOUNT, {
    "GET /api/contacts": () => [SANA],
    "GET /api/trips/current": () => ({ id: "t1", share_enabled: true, notify_contact: false, contact_id: null }),
    "POST /api/trips/stop-sharing": () => new Promise(() => {}),
  });
  const app = renderApp("/app/help");
  await screen.findByRole("heading", { name: "Find help" });
  await act(() => app.router.navigate("/app/settings"));
  await app.user.click(await screen.findByRole("button", { name: "Delete Sana" }));
  await app.user.click(await dialog().findByRole("button", { name: "Stop sharing my trip" }));
  await expectNothingCloses(app, { leave: "Keep contact", running: "Stopping…" });
  const remove = dialog().getByRole<HTMLButtonElement>("button", { name: "Delete contact" });
  expect([remove.disabled, remove.getAttribute("aria-busy")]).toEqual([true, null]); // it does not look as if it deletes

  server.answers["GET /api/trips/current"] = () => new Promise(() => {}); // the new check does not hold her up
  await act(async () => limits.runOut());
  await waitFor(() => expect(document.activeElement!.textContent).toContain("Sharing may not have stopped."));
  expect(remove.disabled).toBe(false);
  await app.user.click(dialog().getByRole("button", { name: "Keep contact" }));
  expect(screen.queryByRole("dialog")).toBeNull();
});

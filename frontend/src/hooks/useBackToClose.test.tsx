import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { createBrowserRouter, RouterProvider } from "react-router";
import { expect, onTestFinished, test, vi } from "vitest";

import { useBackToClose } from "./useBackToClose";

/** Runs when the chat has closed. It gets whether the browser is still on an extra step of the page. */
const afterChat = vi.fn<(isOnExtraStep: boolean) => void>();

function Page() {
  const [chat, setChat] = useState(false);
  const [panel, setPanel] = useState(false);
  const closeChatThen = useBackToClose(chat, () => setChat(false), { isUnderDialogs: true });
  useBackToClose(panel, () => setPanel(false));
  return (
    <>
      <p>Open: {[chat && "chat", panel && "panel"].filter(Boolean).join(" and ") || "nothing"}</p>
      <button onClick={() => setChat(!chat)}>Chat</button>
      <button onClick={() => setPanel(!panel)}>Panel</button>
      <button onClick={() => closeChatThen(() => afterChat(!!window.history.state?.isSecondEntry))}>
        Link in the chat
      </button>
    </>
  );
}

async function showPage() {
  window.history.pushState(null, "", "/before");
  const router = createBrowserRouter([
    { path: "/before", element: <h1>The page before</h1> },
    { path: "/page", element: <Page /> },
    { path: "/next", element: <Page /> },
  ]);
  onTestFinished(() => router.dispose());
  render(<RouterProvider router={router} />);
  await act(() => router.navigate("/page"));
  const user = userEvent.setup();
  const press = (name: string) => user.click(screen.getByRole("button", { name }));
  return { press, router };
}

const expectOpen = (what: string) =>
  waitFor(() => expect(screen.getByText(/^Open/).textContent).toBe(`Open: ${what}`));
/** The browser goes back a moment after the call. */
const steps = () => act(() => new Promise((resolve) => setTimeout(resolve, 30)));

test("Back closes the panel before the chat, also when the chat came second, as on a tablet that is turned", async () => {
  const { press } = await showPage();
  await press("Panel");
  await press("Chat");
  window.history.back();
  await expectOpen("chat");
  window.history.back();
  await expectOpen("nothing");
  window.history.back();
  await screen.findByRole("heading", { name: "The page before" });
});

test("when the chat closes under the panel, the panel stays, and no step without an effect is left", async () => {
  const { press } = await showPage();
  await press("Chat");
  await press("Panel");
  await press("Chat");
  await steps();
  await expectOpen("panel");
  window.history.back();
  await expectOpen("nothing");
  await steps();
  window.history.back();
  await screen.findByRole("heading", { name: "The page before" });
});

test("what comes after the chat waits until its own step is gone, also under the panel", async () => {
  const { press } = await showPage();
  await press("Chat");
  await press("Panel");
  await press("Link in the chat");
  await steps();
  await expectOpen("panel");
  expect(afterChat).not.toHaveBeenCalled();
  await press("Panel");
  await waitFor(() => expect(afterChat.mock.calls).toEqual([[false]]));
});

test.each(["chat", "chat and panel"])("a page arrives while %s is open: each Back has an effect", async (open) => {
  const { press, router } = await showPage();
  await press("Chat");
  if (open !== "chat") await press("Panel");
  await act(() => router.navigate("/next"));
  await expectOpen(open);
  if (open !== "chat") {
    window.history.back();
    await expectOpen("chat");
  }
  window.history.back();
  await expectOpen("nothing");
  expect(router.state.location.pathname).toBe("/next");

  window.history.back();
  await waitFor(() => expect(router.state.location.pathname).toBe("/page"));
  await steps();
  window.history.back();
  await screen.findByRole("heading", { name: "The page before" });
});

test("what she opens before React has drawn the page stays open, and leaves one step for one Back", async () => {
  const { press, router } = await showPage();
  await act(() => router.navigate("/next"));
  const isBack = new Promise<void>((resolve) => {
    onTestFinished(router.subscribe(({ location }) => void (location.pathname === "/page" && resolve())));
  });
  window.history.back();
  await isBack; // the router is there, but on a slow phone React can still need a moment
  fireEvent.click(screen.getByRole("button", { name: "Chat" }));
  await steps();
  await expectOpen("chat");
  await press("Link in the chat");
  await waitFor(() => expect(afterChat.mock.calls).toEqual([[false]]));
  await steps();
  window.history.back();
  await screen.findByRole("heading", { name: "The page before" });
});

test.each(["Panel", "Chat"])("a page arrives while the panel closes: Back closes the %s there", async (name) => {
  const { press, router } = await showPage();
  await press("Panel");
  fireEvent.click(screen.getByRole("button", { name: "Panel" }));
  await act(() => router.navigate("/next")); // before the browser has gone back, which jsdom then no longer does
  await press(name);
  await expectOpen(name.toLowerCase());
  window.history.back();
  await expectOpen("nothing");
  await steps();
  expect(window.location.pathname).toBe("/next");
  expect(router.state.location.pathname).toBe("/next");
});

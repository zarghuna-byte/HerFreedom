import { useQueryClient } from "@tanstack/react-query";
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import type { UserEvent } from "@testing-library/user-event";
import { expect, onTestFinished, test, vi } from "vitest";

import contacts from "../../content/emergency-contacts.json";
import welcome from "../../content/rumi-welcome.json";
import { changeAccount } from "../../hooks/useMe";
import type { components } from "../../services/api-types";
import { ACCOUNT, renderApp, stubMe } from "../../test-utils";

type ChatReply = components["schemas"]["ChatReply"];

// Stand-ins, so that these tests stay the same while the real pages are built.
const { Page } = vi.hoisted(() => ({
  Page: () => (
    <>
      <h1>A page</h1>
      <button>Something to do</button>
    </>
  ),
}));
vi.mock("../../pages/SafeRoute", () => ({ default: Page }));
vi.mock("../../pages/SafetyMap", () => ({ default: Page }));
vi.mock("../../pages/SharedTrip", () => ({ default: Page }));
vi.mock("../../pages/Settings", () => ({
  default: function SignOutHere() {
    const client = useQueryClient();
    return (
      <>
        <h1>Settings</h1>
        <button onClick={() => changeAccount(client, null)}>Sign out</button>
        <button onClick={() => changeAccount(client, { ...ACCOUNT, id: "account-2" })}>Someone else signs in</button>
      </>
    );
  },
}));

const EMERGENCY = "If you are in danger now, press one of these numbers to call.";

const reply = (changes: Partial<ChatReply> = {}): ChatReply => ({
  kind: "answer",
  reply: "It compares routes.",
  emergency: { text: EMERGENCY, local: null, contacts },
  suggestions: [],
  links: [],
  ...changes,
});

type Sent = { message: string; page: string | null };

/** `answer` gets what the chat sends. It returns the reply, or throws when there is no network. */
function stubChat(answer: (sent: Sent, signal: AbortSignal) => unknown, me: Parameters<typeof stubMe>[0] = "guest") {
  const fetchMock = stubMe(me);
  const others = fetchMock.getMockImplementation()!;
  const sent: Sent[] = [];
  fetchMock.mockImplementation(async (url, init) => {
    if (url !== "/api/chatbot/message") return others(url, init);
    sent.push(JSON.parse(init!.body as string));
    const result = await answer(sent.at(-1)!, init!.signal!);
    return result instanceof Response ? result : Response.json(result);
  });
  return sent;
}

const noNetwork = () => {
  throw new TypeError("Failed to fetch");
};

/** No answer comes. Like the real `fetch`, it stops when the chat gives up. */
const silence = (_: Sent, signal: AbortSignal) =>
  new Promise((_resolve, reject) => signal.addEventListener("abort", () => reject(signal.reason)));

const openButton = () => screen.findByRole("button", { name: "Chat with Rumi" });
const chat = () => screen.getByRole("dialog", { name: "Chat with Rumi" });
const inChat = () => within(chat());
const box = () => inChat().getByRole<HTMLInputElement>("textbox", { name: "Your question" });
const numbers = () => inChat().queryAllByRole("link", { name: /^Call / });
const isBefore = (first: Element, second: Element) =>
  !!(first.compareDocumentPosition(second) & Node.DOCUMENT_POSITION_FOLLOWING);

async function openChat(path = "/app/route", options?: Parameters<typeof renderApp>[1]) {
  const app = renderApp(path, options);
  await screen.findByRole("heading", { level: 1 });
  await app.user.click(await openButton());
  return app;
}

const ask = (user: UserEvent, question: string) => user.type(box(), `${question}{Enter}`);

/** The browser stops the page right after this event, so React has no time for work that it puts off. */
function leaveSite() {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", false);
  window.dispatchEvent(new Event("pagehide"));
}

// Opening, closing and the first visit

test("the button opens the chat, and minimising it returns the focus and keeps the conversation", async () => {
  stubChat(() => reply());
  const { user } = await openChat();
  expect(document.activeElement).toBe(box());
  await ask(user, "How does SafeRoute work?");
  await inChat().findByText("It compares routes.");
  await user.type(box(), "And th");

  await user.click(screen.getByRole("button", { name: "Minimise chat" }));
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(document.activeElement).toBe(await openButton());

  await user.keyboard("{Enter}");
  expect(inChat().getByText("It compares routes.")).toBeDefined();
  expect(box().value).toBe("And th");
});

test("Escape minimises the chat and returns the focus to its button", async () => {
  stubChat(() => reply());
  const { user } = await openChat();
  await user.keyboard("{Escape}");
  expect(screen.queryByRole("dialog")).toBeNull();
  await waitFor(async () => expect(document.activeElement).toBe(await openButton()));
});

test("Escape in the page beside the chat also minimises it, and the focus stays where it was", async () => {
  stubChat(() => reply());
  const { user } = await openChat();
  const inPage = screen.getByRole("button", { name: "Something to do" });
  inPage.focus();
  await user.keyboard("{Escape}");
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(document.activeElement).toBe(inPage);
});

test("the chat opens with a greeting and questions to press", async () => {
  const sent = stubChat(() => reply());
  const { user } = await openChat();
  expect(inChat().getByText(new RegExp(welcome.greeting))).toBeDefined();
  for (const question of welcome.questions) expect(inChat().getByRole("button", { name: question })).toBeDefined();

  await user.click(inChat().getByRole("button", { name: welcome.questions[1] }));
  await inChat().findByText("It compares routes.");
  expect(sent.map(({ message }) => message)).toEqual([welcome.questions[1]]);
  expect(document.activeElement).toBe(box()); // the button that was pressed is gone
});

test("the introduction says what Rumi is and how the messages go away, until it is dismissed", async () => {
  stubChat(() => reply());
  const { user } = await openChat();
  const introduction = inChat().getByRole("note").textContent!;
  expect(introduction).toMatch(/not a person and not an emergency service/);
  expect(introduction).toMatch(/In danger, press Emergency on this screen/);
  expect(introduction).toMatch(/Minimise only hides/);
  expect(introduction).toMatch(/Clear chat/);
  expect(introduction).toMatch(/reload or close this page/);

  await user.click(inChat().getByRole("button", { name: "Got it" }));
  expect(inChat().queryByRole("note")).toBeNull();
  expect(document.activeElement).toBe(box());
  await user.click(screen.getByRole("button", { name: "Minimise chat" }));
  await user.click(await openButton());
  expect(inChat().queryByRole("note")).toBeNull();
  // Nothing in the browser tells the next person that the chat was used.
  expect(window.localStorage).toHaveLength(0);
  expect(window.sessionStorage).toHaveLength(0);
});

// Replies

test("a new reply is announced, and the box is empty and ready for the next question", async () => {
  const sent = stubChat(() => reply());
  const { user } = await openChat();
  const log = inChat().getByRole("log");
  expect(log.getAttribute("aria-live")).toBe("polite");
  await ask(user, "How does SafeRoute work?");
  expect(within(log).getByText("How does SafeRoute work?")).toBeDefined();
  await within(log).findByText("It compares routes.");
  expect(sent).toEqual([{ message: "How does SafeRoute work?", page: "/app/route" }]);
  expect(box().value).toBe("");
  expect(document.activeElement).toBe(box());
});

test("HTML in a question and in a reply is shown as text", async () => {
  const html = '<img src=x onerror="alert(1)"><b>bold</b>';
  stubChat(({ message }) => reply({ reply: `Reply: ${message}`, suggestions: [`Chip: ${html}`] }));
  const { user } = await openChat();
  fireEvent.change(box(), { target: { value: html } });
  await user.keyboard("{Enter}");
  await inChat().findByText(`Reply: ${html}`);
  expect(inChat().getByText(html)).toBeDefined();
  expect(inChat().getByRole("button", { name: `Chip: ${html}` })).toBeDefined();
  expect(chat().querySelector("img, b")).toBeNull();
});

test("an answer comes with links, more questions, and a clear way to the emergency numbers", async () => {
  const sent = stubChat(() =>
    reply({ links: [{ label: "Safety Map", path: "/app/map" }], suggestions: ["What is a hotspot?"] }),
  );
  const { user, router } = await openChat();
  await ask(user, "How does SafeRoute work?");
  await inChat().findByText("It compares routes.");
  expect(numbers()).toHaveLength(0);

  const toNumbers = inChat().getByRole("button", { name: "See emergency numbers" });
  await user.click(toNumbers);
  expect(within(screen.getByRole("dialog", { name: "Emergency numbers" })).getAllByRole("listitem")).toHaveLength(
    contacts.length,
  );
  await user.keyboard("{Escape}");
  expect(screen.queryByRole("dialog", { name: "Emergency numbers" })).toBeNull();
  expect(document.activeElement).toBe(toNumbers); // the chat is still there

  await user.click(inChat().getByRole("button", { name: "What is a hotspot?" }));
  await waitFor(() => expect(sent).toHaveLength(2));
  await waitFor(() => expect(inChat().getAllByText("It compares routes.")).toHaveLength(2));
  expect(inChat().getAllByRole("button", { name: "What is a hotspot?" })).toHaveLength(1); // only under the last reply

  await user.click(inChat().getByRole("link", { name: "Safety Map" }));
  await waitFor(() => expect(router.state.location.pathname).toBe("/app/map"));
  expect(chat()).toBeDefined(); // on a wide screen, the chat has its own place
});

test("an urgent reply starts with the numbers, in her language, and the answer comes after them", async () => {
  const local = { lang: "ur", text: "اگر آپ خطرے میں ہیں" } as const;
  stubChat(() => reply({ kind: "urgent", emergency: { text: EMERGENCY, local, contacts } }));
  const { user } = await openChat();
  await ask(user, "مدد");
  const answer = await inChat().findByText("It compares routes.");
  expect(numbers()).toHaveLength(contacts.length);
  expect(numbers()[0]!.closest("details")).toBeNull();
  expect(isBefore(numbers().at(-1)!, answer)).toBe(true);
  expect(isBefore(inChat().getByText(EMERGENCY), numbers()[0]!)).toBe(true);
  const line = inChat().getByText(local.text);
  expect([line.lang, line.dir]).toEqual(["ur", "rtl"]);
});

test("Roman Urdu is written from left to right", async () => {
  const local = { lang: "ur-Latn", text: "Agar aap khatre mein hain" } as const;
  stubChat(() => reply({ kind: "urgent", emergency: { text: EMERGENCY, local, contacts } }));
  const { user } = await openChat();
  await ask(user, "madad");
  const line = await inChat().findByText(local.text);
  expect([line.lang, line.dir]).toEqual(["ur-Latn", "ltr"]);
});

test("a message that Rumi does not understand gets questions to try and the open numbers", async () => {
  stubChat(() => reply({ kind: "fallback", reply: "I do not know.", suggestions: ["What is SheRoute?"] }));
  const { user } = await openChat();
  await ask(user, "someone is behind my scooter");
  await inChat().findByText("I do not know.");
  expect(inChat().getByRole("button", { name: "What is SheRoute?" })).toBeDefined();
  expect(inChat().getByText(EMERGENCY)).toBeDefined();
  expect(numbers()).toHaveLength(contacts.length);
});

// When no answer comes

test("without a network, the numbers show at once and the question stays in the box", async () => {
  let answer: (sent: Sent) => unknown = noNetwork;
  const sent = stubChat((question) => answer(question));
  const { user } = await openChat();
  await ask(user, "I need the police");
  await inChat().findByText(/We could not reach SheRoute/);
  expect(numbers()).toHaveLength(contacts.length);
  expect(box().value).toBe("I need the police");
  expect(document.activeElement).toBe(box());

  answer = () => reply();
  await user.click(inChat().getByRole("button", { name: "Try again" }));
  await inChat().findByText("It compares routes.");
  expect(sent.map(({ message }) => message)).toEqual(["I need the police", "I need the police"]);
  expect(inChat().queryByText(/We could not reach SheRoute/)).toBeNull();
  expect(box().value).toBe("");
  expect(document.activeElement).toBe(box());
});

test("when the server fails, the numbers show at once and the question stays in the box", async () => {
  stubChat(() => new Response("Bad gateway", { status: 502 }));
  const { user } = await openChat();
  await ask(user, "I need the police");
  await inChat().findByText(/SheRoute did not answer as expected/);
  expect(numbers()).toHaveLength(contacts.length);
  expect(box().value).toBe("I need the police");
  expect(inChat().getByText(/Your question is still in the box/)).toBeDefined();
});

test("a pressed question that fails is not said to be in the box, because it never was", async () => {
  stubChat(noNetwork);
  const { user } = await openChat();
  await user.click(inChat().getByRole("button", { name: "What is this page?" }));
  await inChat().findByText(/We could not reach SheRoute/);
  expect(box().value).toBe("");
  expect(inChat().queryByText(/still in the box/)).toBeNull();
  expect(inChat().getByRole("button", { name: "Try again" })).toBeDefined();
});

test("when an answer takes long, the numbers show after two seconds, and after ten the chat gives up", async () => {
  stubChat(silence);
  const { user } = await openChat();
  await user.type(box(), "I need the police");
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  onTestFinished(() => void vi.useRealTimers());
  fireEvent.submit(box().form!);

  await act(() => vi.advanceTimersByTimeAsync(1_900));
  expect(numbers()).toHaveLength(0);
  await act(() => vi.advanceTimersByTimeAsync(200));
  expect(inChat().getByText(/takes longer than usual/)).toBeDefined();
  expect(numbers()).toHaveLength(contacts.length);
  expect(box().value).toBe("I need the police");

  await act(() => vi.advanceTimersByTimeAsync(8_000));
  expect(inChat().getByText(/We could not reach SheRoute/)).toBeDefined();
  expect(inChat().getByRole("button", { name: "Try again" })).toBeDefined();
  expect(numbers()).toHaveLength(contacts.length);
  expect(box().value).toBe("I need the police");
});

test("a new question takes the place of one that still waits, and what she types meanwhile is not lost", async () => {
  const late = new Map<string, (value: unknown) => void>();
  stubChat(({ message }) => new Promise((resolve) => late.set(message, resolve)));
  const { user } = await openChat();
  await ask(user, "first");
  await user.clear(box());
  await ask(user, "second");
  await user.type(box(), " and more");
  await act(async () => late.get("first")!(reply({ reply: "The first answer" })));
  await act(async () => late.get("second")!(reply({ reply: "The second answer" })));
  await inChat().findByText("The second answer");
  expect(inChat().queryByText("The first answer")).toBeNull();
  expect(box().value).toBe("second and more");
});

test("an empty question is not sent, and one of 500 characters is the longest", async () => {
  const sent = stubChat(() => reply());
  const { user } = await openChat();
  await ask(user, "   ");
  expect(sent).toHaveLength(0);
  expect(box().maxLength).toBe(500);
  expect(inChat().getByRole("status").textContent).toBe("");
  fireEvent.change(box(), { target: { value: "a".repeat(500) } });
  expect(inChat().getByRole("status").textContent).toMatch(/500 characters/);
});

// Privacy

test("a question is nowhere except in the chat", async () => {
  stubChat(() => reply({ reply: "The secret answer" }));
  const { user, router } = await openChat("/app/route", { browserHistory: true });
  await ask(user, "my secret question");
  await inChat().findByText("The secret answer");
  expect(document.title).toBe("SafeRoute | SheRoute");
  expect(window.location.href).not.toContain("secret");
  expect(JSON.stringify([window.history.state, router.state.location])).not.toContain("secret");
  expect(document.cookie).toBe("");
  // The browser does not keep it either: no suggestions later, and no spelling service.
  expect(box().autocomplete).toBe("off");
  expect(box().getAttribute("spellcheck")).toBe("false");
  expect(box().name).toBe("");
  leaveSite(); // the router stores how far each page was scrolled
  expect(JSON.stringify([{ ...window.localStorage }, { ...window.sessionStorage }])).not.toMatch(/secret|rumi|chat/i);
});

test.each(["/t/some-token", "/nowhere"])("the address %s is not sent to the server", async (path) => {
  const sent = stubChat(() => reply());
  const { user } = await openChat(path);
  await ask(user, "What is this page?");
  await inChat().findByText("It compares routes.");
  expect(sent).toEqual([{ message: "What is this page?", page: null }]);
});

test("Clear chat removes everything, and an answer that comes later does not bring it back", async () => {
  const late: ((value: unknown) => void)[] = [];
  let answer: () => unknown = () => reply();
  stubChat(() => answer());
  const { user } = await openChat();
  await ask(user, "my first question");
  await inChat().findByText("It compares routes.");
  answer = () => new Promise((resolve) => late.push(resolve));
  await ask(user, "my second question");
  await user.type(box(), " and more");

  await user.click(inChat().getByRole("button", { name: "Clear chat" }));
  await act(async () => late[0]!(reply({ reply: "The late answer" })));
  expect(chat().textContent).not.toMatch(/question and|my first|my second|It compares|late answer/);
  expect(box().value).toBe("");
  expect(document.activeElement).toBe(box());
  expect(inChat().getByText(new RegExp(welcome.greeting))).toBeDefined();
});

test.each(["Sign out", "Someone else signs in"])("%s: the conversation is gone", async (change) => {
  stubChat(() => reply(), {});
  const { user } = await openChat("/app/settings");
  await screen.findByRole("link", { name: "Signed in as Amina" });
  await ask(user, "my question");
  await inChat().findByText("It compares routes.");
  await user.type(box(), "half a");
  await user.click(screen.getByRole("button", { name: change }));
  await waitFor(() => expect(inChat().queryByText("my question")).toBeNull());
  expect(box().value).toBe("");
});

test("a guest who signs in keeps her conversation", async () => {
  stubChat(() => reply());
  const { user } = await openChat("/app/settings");
  await screen.findByRole("link", { name: "Sign in" });
  await ask(user, "my question");
  await inChat().findByText("It compares routes.");
  await user.click(screen.getByRole("button", { name: "Someone else signs in" }));
  await screen.findByRole("link", { name: "Signed in as Amina" });
  expect(inChat().getByText("my question")).toBeDefined();
});

test("leaving the site clears the chat, because the browser can show the page again as it was", async () => {
  stubChat(() => reply());
  const { user } = await openChat();
  await ask(user, "my question");
  await inChat().findByText("It compares routes.");
  leaveSite();
  expect(inChat().queryByText("my question")).toBeNull();
});

// On a phone

test("on a phone, the chat covers the page, and Emergency stays in reach", async () => {
  stubChat(() => reply());
  const { user } = await openChat("/app/route", { width: "phone" });
  expect(screen.getByRole("main", { hidden: true }).closest("[inert]")).not.toBeNull();
  expect(screen.queryByRole("navigation", { name: "Main" })).toBeNull();
  const emergency = screen.getByRole("button", { name: "Emergency" });
  expect(emergency.closest("[inert]")).toBeNull();
  await user.click(emergency);
  expect(within(screen.getByRole("dialog", { name: "Emergency numbers" })).getAllByRole("listitem").length).toBe(
    contacts.length,
  );
  await user.keyboard("{Escape}");
  expect(chat()).toBeDefined(); // Escape closed only what was on top

  await user.click(screen.getByRole("button", { name: "Minimise chat" }));
  expect(screen.getByRole("main").closest("[inert]")).toBeNull();
  expect(screen.getByRole("navigation", { name: "Main" })).toBeDefined();
});

test("on a wide screen, the page beside the chat stays usable", async () => {
  stubChat(() => reply());
  await openChat();
  expect(document.querySelector("[inert]")).toBeNull();
});

test("the Back button closes what is on top: the emergency numbers, then the chat, then the page", async () => {
  stubChat(() => reply());
  const { user, router } = renderApp("/", { width: "phone", browserHistory: true });
  await act(() => router.navigate("/app/route"));
  await user.click(await openButton());
  await user.click(screen.getByRole("button", { name: "Emergency" }));

  window.history.back();
  await waitFor(() => expect(screen.queryByRole("dialog", { name: "Emergency numbers" })).toBeNull());
  await user.click(box());
  window.history.back();
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  await waitFor(async () => expect(document.activeElement).toBe(await openButton()));
  expect(window.location.pathname).toBe("/app/route");
  window.history.back();
  await waitFor(() => expect(router.state.location.pathname).toBe("/"));
});

test("closing the emergency numbers and the chat in another way leaves no extra steps behind", async () => {
  stubChat(() => reply());
  const { user, router } = renderApp("/", { width: "phone", browserHistory: true });
  await act(() => router.navigate("/app/route"));
  const steps = () => act(() => new Promise((resolve) => setTimeout(resolve, 20)));
  await user.click(await openButton());
  await user.click(screen.getByRole("button", { name: "Emergency" }));
  await user.keyboard("{Escape}");
  await steps();
  expect(chat()).toBeDefined();
  await user.click(screen.getByRole("button", { name: "Minimise chat" }));
  await steps();
  expect(window.location.pathname).toBe("/app/route");
  window.history.back();
  await waitFor(() => expect(router.state.location.pathname).toBe("/"));
});

test("on a phone, a link in the chat closes it, and its page is one step from the page before", async () => {
  stubChat(() => reply({ links: [{ label: "Safety Map", path: "/app/map" }] }));
  const { user, router } = await openChat("/app/route", { width: "phone", browserHistory: true });
  await ask(user, "What does the map show?");
  await user.click(await inChat().findByRole("link", { name: "Safety Map" }));
  expect(screen.queryByRole("dialog")).toBeNull();
  await waitFor(() => expect(router.state.location.pathname).toBe("/app/map"));
  await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("heading", { level: 1 })));
  window.history.back();
  await waitFor(() => expect(router.state.location.pathname).toBe("/app/route"));
  expect(window.location.pathname).toBe("/app/route");
});

test("on a touch screen, the focus goes to the chat and not into the box, so no keyboard covers the reply", async () => {
  stubChat(() => reply({ suggestions: ["What is a hotspot?"] }));
  const { user } = await openChat("/app/route", { width: "phone", touch: true });
  expect(document.activeElement).toBe(chat());
  await ask(user, "What does the map show?");
  await inChat().findByText("It compares routes.");
  expect(document.activeElement).toBe(chat());
  await user.click(inChat().getByRole("button", { name: "Clear chat" }));
  expect(document.activeElement).toBe(chat());
});

test("on a phone, the chat and Emergency stay above the keyboard on the screen", async () => {
  const viewport = Object.assign(new EventTarget(), { scale: 1, offsetTop: 0, height: 640 });
  vi.stubGlobal("visualViewport", viewport);
  stubChat(() => reply());
  const { user } = await openChat("/app/route", { width: "phone", touch: true });
  const dock = chat().parentElement!;
  expect(dock.contains(screen.getByRole("button", { name: "Emergency" }))).toBe(true);
  expect([dock.style.top, dock.style.height]).toEqual(["0px", "640px"]);

  Object.assign(viewport, { height: 380, offsetTop: 40 }); // the keyboard is open
  viewport.dispatchEvent(new Event("resize"));
  expect([dock.style.top, dock.style.height]).toEqual(["40px", "380px"]);

  Object.assign(viewport, { scale: 2, height: 190 }); // she zooms in to read
  viewport.dispatchEvent(new Event("resize"));
  expect(dock.style.height).toBe("380px");

  await user.click(screen.getByRole("button", { name: "Minimise chat" }));
  expect([dock.style.top, dock.style.height]).toEqual(["", ""]);
});

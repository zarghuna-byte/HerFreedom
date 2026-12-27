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

/** For the tests of time: sends `question` and returns `wait`, which lets the milliseconds pass. */
function sendAndCount(question: string) {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  onTestFinished(() => void vi.useRealTimers());
  send(question);
  return (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
}

function send(question: string) {
  fireEvent.change(box(), { target: { value: question } });
  fireEvent.submit(box().form!);
}

type Layout = { firstNumberAt: () => number; replyAt?: (element: Element) => number; height: () => number };

/** jsdom has no layout. This one has the numbers under each other, 100 px apart, and everything else at `replyAt`. */
function stubLayout({ firstNumberAt, replyAt = () => 0, height }: Layout) {
  const scroller = inChat().getByRole("log").parentElement!;
  const measure = vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
    if (this === scroller) return { top: 0, bottom: height() } as DOMRect;
    const place = [...scroller.querySelectorAll('a[href^="tel:"]')].indexOf(this);
    const top = (place === -1 ? replyAt(this) : firstNumberAt() + place * 100) - scroller.scrollTop;
    return { top, bottom: top + 48 } as DOMRect;
  });
  onTestFinished(() => void measure.mockRestore());
  return scroller;
}

/** With `stubLayout`: the numbers that are whole in a chat of this height. */
const numbersInView = (height: number) =>
  numbers().filter((number) => {
    const { top, bottom } = number.getBoundingClientRect();
    return top >= 0 && bottom <= height;
  });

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

test("Escape is for the emergency numbers while they are on top, also when nothing has the focus", async () => {
  stubChat(() => reply());
  const { user } = await openChat();
  await user.click(screen.getByRole("button", { name: "Emergency" }));
  (document.activeElement as HTMLElement).blur();
  expect(document.activeElement).toBe(document.body);
  await user.keyboard("{Escape}");
  expect(screen.queryByRole("dialog", { name: "Emergency numbers" })).toBeNull();
  expect(chat()).toBeDefined();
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

test("a question stays the same element when its answer comes, because a new one would be announced again", async () => {
  let arrive!: (value: unknown) => void;
  stubChat(() => new Promise((resolve) => (arrive = resolve)));
  const { user } = await openChat();
  await ask(user, "How does SafeRoute work?");
  const question = inChat().getByText("How does SafeRoute work?");
  expect(inChat().queryByText("It compares routes.")).toBeNull();
  await act(async () => arrive(reply()));
  await inChat().findByText("It compares routes.");
  expect(inChat().getByText("How does SafeRoute work?")).toBe(question);
});

test.each(["answer", "fallback", "urgent"] as const)("%s: the reply starts at the top of the chat", async (kind) => {
  let arrive!: (value: unknown) => void;
  stubChat(() => new Promise((resolve) => (arrive = resolve)));
  const { user } = await openChat();
  // With numbers, the first one has room below the start of the reply.
  const scroller = stubLayout({ firstNumberAt: () => 760, replyAt: () => 640, height: () => 500 });
  await ask(user, "How does SafeRoute work?");
  scroller.scrollTop = 100; // while she waits, there is nothing below the question to scroll to
  await act(async () => arrive(reply({ kind })));
  const answer = await inChat().findByText("It compares routes.");
  expect(answer.getBoundingClientRect().top).toBe(12); // the space at the edge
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
    reply({ links: [{ label: "Safety Map", path: "/app/uk-map" }], suggestions: ["What is a hotspot?"] }),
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
  await waitFor(() => expect(router.state.location.pathname).toBe("/app/uk-map"));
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

test("open numbers stay when the next question is sent and after its answer, until the chat is cleared", async () => {
  let answer: (sent: Sent, signal: AbortSignal) => unknown = () => reply({ kind: "fallback", reply: "I do not know." });
  stubChat((...args) => answer(...args));
  const { user } = await openChat();
  await ask(user, "someone is behind my scooter");
  await inChat().findByText("I do not know.");
  const [first] = numbers();

  let arrive!: (value: unknown) => void;
  answer = () => new Promise((resolve) => (arrive = resolve));
  await ask(user, "he is still there");
  expect(numbers()).toHaveLength(contacts.length);
  expect(numbers()[0]).toBe(first);
  expect(isBefore(inChat().getByText("he is still there"), first!)).toBe(true); // they come along with the conversation

  await act(async () => arrive(reply()));
  await inChat().findByText("It compares routes.");
  expect(numbers()).toHaveLength(contacts.length);
  expect(numbers()[0]).toBe(first);
  expect(inChat().queryByRole("button", { name: "See emergency numbers" })).toBeNull(); // there is nothing more to see

  await user.click(inChat().getByRole("button", { name: "Clear chat" }));
  expect(numbers()).toHaveLength(0);
});

test("an answer to the next question also leaves open numbers at their place", async () => {
  let answer: (sent: Sent, signal: AbortSignal) => unknown = () => reply({ kind: "fallback", reply: "I do not know." });
  stubChat((...args) => answer(...args));
  const { user } = await openChat();
  const shows = (text: string) => chat().textContent.includes(text);
  // The next question and its answer are above the numbers.
  stubLayout({
    firstNumberAt: () => (shows("It compares") ? 1_000 : shows("still there") ? 700 : 400),
    replyAt: () => 640,
    height: () => 500,
  });
  await ask(user, "someone is behind my scooter");
  await inChat().findByText("I do not know.");

  let arrive!: (value: unknown) => void;
  answer = () => new Promise((resolve) => (arrive = resolve));
  await ask(user, "he is still there");
  const placeOfFirst = () => numbers()[0]!.getBoundingClientRect();
  expect(placeOfFirst().bottom).toBe(488); // at the lower edge, so that the answer has room above it
  await act(async () => arrive(reply()));
  await inChat().findByText("It compares routes.");
  expect(placeOfFirst().bottom).toBe(488);
});

// The words of an urgent reply, after the next question

const SAME_NUMBERS = "You find the same numbers behind the Emergency button on every page.";
const SAD = "I am sorry that things are so painful now. Nobody has to carry this alone.";
const NOT_HER_FAULT = "I am sorry. This is not your fault. The list also has the Bolo helpline for women.";
const DANGER = `${EMERGENCY} I am only a guide, so I cannot call for you.`;
const ROMAN_URDU = { lang: "ur-Latn", text: "Agar aap khatre mein hain" } as const;

const urgent = (text: string, local: ChatReply["emergency"]["local"] = null) =>
  reply({ kind: "urgent", reply: SAME_NUMBERS, emergency: { text, local, contacts } });
const REPLIES: Record<string, ChatReply> = {
  "I want to end my life": urgent(SAD),
  "my husband beats me": urgent(NOT_HER_FAULT),
  "mera shohar mujhe marta hai": urgent(NOT_HER_FAULT, ROMAN_URDU),
  "he is outside the door": urgent(DANGER),
  "I like biryani": reply({ kind: "fallback", reply: "I do not know." }),
};
/** Any other question gets an ordinary answer. */
const replyTo = ({ message }: Sent) => REPLIES[message] ?? reply();

const howOften = (text: string) => chat().textContent.split(text).length - 1;
const card = () => numbers()[0]!.closest("ul")!.parentElement!;
/** Sends `question` and waits for what comes of it. */
async function askAndRead(user: UserEvent, question: string) {
  await ask(user, question);
  await waitFor(() => expect(box().value).toBe(""));
}

test.each([
  ["I want to end my life", SAD, "I like biryani", EMERGENCY],
  ["I want to end my life", SAD, "he is outside the door", DANGER],
  ["my husband beats me", NOT_HER_FAULT, "he is outside the door", DANGER],
  ["my husband beats me", NOT_HER_FAULT, "I like biryani", EMERGENCY],
])("“%s” keeps its words, %j, when “%s” brings others to the numbers", async (first, words, next, newWords) => {
  stubChat(replyTo);
  const { user } = await openChat();
  await askAndRead(user, first);
  expect(within(card()).getByText(words)).toBeDefined();
  await askAndRead(user, next);
  expect(card().textContent).toContain(newWords);
  expect(card().textContent).not.toContain(words);
  expect(numbers()).toHaveLength(contacts.length); // they are not repeated

  // In the bubble at its own question, before the sentence about the Emergency button
  const old = inChat().getByText(words);
  expect(isBefore(inChat().getByText(first), old)).toBe(true);
  expect(isBefore(old, inChat().getByText(next))).toBe(true);
  expect(old.closest("p")!.textContent).toBe(`Rumi: ${words}${SAME_NUMBERS}`);
});

test("the words of every urgent reply stay in a longer conversation, until Clear chat", async () => {
  let answer: (sent: Sent) => unknown = replyTo;
  stubChat((sent) => answer(sent));
  const { user } = await openChat();
  await askAndRead(user, "I want to end my life");
  await askAndRead(user, "mera shohar mujhe marta hai");
  await askAndRead(user, "I like biryani");
  function expectAll() {
    const line = inChat().getByText(ROMAN_URDU.text);
    expect([line.lang, line.dir]).toEqual(["ur-Latn", "ltr"]);
    expect(line.closest("p")!.textContent).toBe(`Rumi: ${ROMAN_URDU.text}${NOT_HER_FAULT}${SAME_NUMBERS}`);
    const inOrder = ["I want to end my life", SAD, "mera shohar mujhe marta hai", NOT_HER_FAULT, "I like biryani"];
    const places = inOrder.map((text) => inChat().getByText(text));
    for (const [i, place] of places.slice(1).entries()) expect(isBefore(places[i]!, place)).toBe(true);
    for (const words of [SAD, NOT_HER_FAULT, ROMAN_URDU.text]) expect(card().textContent).not.toContain(words);
    expect(numbers()).toHaveLength(contacts.length);
  }
  expectAll();

  answer = noNetwork;
  await ask(user, "are you there");
  await inChat().findByText(/We could not reach SheRoute/);
  expectAll();
  await user.click(screen.getByRole("button", { name: "Minimise chat" }));
  await user.click(await openButton());
  expectAll();

  await user.click(inChat().getByRole("button", { name: "Clear chat" }));
  for (const words of [SAD, NOT_HER_FAULT, ROMAN_URDU.text, SAME_NUMBERS]) expect(howOften(words)).toBe(0);
});

test.each([
  { reads: "a number", at: null, held: () => numbers()[0]! },
  { reads: "a text above the numbers", at: 350, held: () => inChat().getByText("I like biryani") },
  { reads: "the words with the numbers", at: 480, held: () => numbers()[0]! },
])("$reads: it keeps its place when the words of an older reply come in above it", async ({ at, held }) => {
  let arrive!: (value: unknown) => void;
  let answer: (sent: Sent) => unknown = replyTo;
  stubChat((sent) => answer(sent));
  const { user } = await openChat();
  // 300 px of words come in above everything else. With the numbers there are 100 px of words now, and not 200.
  const haveMoved = () => numbers().length > 0 && !card().textContent.includes(SAD);
  const scroller = stubLayout({
    firstNumberAt: () => (haveMoved() ? 1_300 : 1_000),
    replyAt: (element) => {
      if (numbers().length > 0 && element.contains(numbers()[0]!)) return haveMoved() ? 1_200 : 800;
      return haveMoved() ? 700 : 400;
    },
    height: () => 500,
  });
  await askAndRead(user, "I want to end my life");
  answer = () => new Promise((resolve) => (arrive = resolve));
  await ask(user, "I like biryani");
  if (at !== null) scroller.scrollTop = at; // she has scrolled up to read
  expect(numbersInView(500).length > 0).toBe(at === null);
  const placeBefore = held().getBoundingClientRect().top;

  await act(async () => arrive(REPLIES["I like biryani"]));
  expect(haveMoved()).toBe(true);
  expect(held().getBoundingClientRect().top).toBe(placeBefore);
});

test("while the words are with the numbers, they are not at the question as well", async () => {
  let answer: (sent: Sent, signal: AbortSignal) => unknown = replyTo;
  stubChat((...args) => answer(...args));
  await openChat();
  const wait = sendAndCount("I want to end my life");
  await wait(0);
  const expectOnlyInCard = () => {
    expect(card().textContent).toContain(SAD);
    expect(howOften(SAD)).toBe(1);
  };
  expectOnlyInCard();
  send("How does SafeRoute work?");
  await wait(0);
  expect(inChat().getByText("It compares routes.")).toBeDefined();
  expectOnlyInCard();

  answer = silence;
  send("he is outside the door");
  await wait(500);
  expectOnlyInCard(); // while it waits
  await wait(2_000);
  expect(inChat().getByText(/takes longer than usual/)).toBeDefined();
  expectOnlyInCard();
  await wait(8_000);
  expect(inChat().getByText(/We could not reach SheRoute/)).toBeDefined();
  expectOnlyInCard();
});

test.each(["I like biryani", "he is outside the door"])(
  "a screen reader hears the reply to “%s” once, and not the older words again when they move",
  async (next) => {
    let arrive!: (value: unknown) => void;
    let answer: (sent: Sent) => unknown = replyTo;
    stubChat((sent) => answer(sent));
    const { user } = await openChat();
    await askAndRead(user, "mera shohar mujhe marta hai");
    answer = () => new Promise((resolve) => (arrive = resolve));
    await ask(user, next);

    // What is new or changed in the log, except where `aria-live` is off
    const said: string[] = [];
    const observer = new MutationObserver((records) => {
      for (const { type, target, addedNodes } of records) {
        for (const node of type === "characterData" ? [target] : addedNodes) {
          const element = node instanceof Element ? node : node.parentElement!;
          if (element.closest("[aria-live]")!.getAttribute("aria-live") !== "off") said.push(node.textContent!);
        }
      }
    });
    observer.observe(inChat().getByRole("log"), { childList: true, characterData: true, subtree: true });
    await act(async () => arrive(REPLIES[next]));
    observer.disconnect();

    expect(inChat().getByText(NOT_HER_FAULT)).toBeDefined();
    expect(inChat().getByText(ROMAN_URDU.text)).toBeDefined();
    expect(said.sort()).toEqual([REPLIES[next]!.emergency.text, `Rumi: ${REPLIES[next]!.reply}`].sort());
  },
);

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

test("once numbers show, Send and Try again do not take them away", async () => {
  stubChat(silence);
  await openChat();
  const wait = sendAndCount("I need the police");
  await wait(2_100);
  const [first] = numbers();
  expect(first).toBeDefined();

  send("I need the police now");
  expect(numbers()[0]).toBe(first);
  expect(inChat().getByText("I need the police now")).toBeDefined();
  expect(inChat().queryByText("I need the police")).toBeNull();

  await wait(10_100);
  expect(inChat().getByText(/We could not reach SheRoute/)).toBeDefined();
  expect(numbers()[0]).toBe(first);
  fireEvent.click(inChat().getByRole("button", { name: "Try again" }));
  expect(inChat().getByText(/takes longer than usual/)).toBeDefined();
  expect(numbers()[0]).toBe(first);
});

test("sending again and again does not put the numbers off", async () => {
  stubChat(silence);
  await openChat();
  const wait = sendAndCount("help");
  await wait(1_500);
  expect(numbers()).toHaveLength(0);
  send("help");
  await wait(600); // 2.1 seconds after the first time
  expect(numbers()).toHaveLength(contacts.length);
  send("help");
  await wait(1_500);
  send("help");
  expect(numbers()).toHaveLength(contacts.length);
});

test("a double press on Send is one question: it opens no numbers and does not put them off", async () => {
  let arrive!: (value: unknown) => void;
  const signals: AbortSignal[] = [];
  stubChat((_, signal) => new Promise((resolve) => (signals.push(signal), (arrive = resolve))));
  await openChat();
  const wait = sendAndCount("How does SafeRoute work?");
  await wait(300);
  send("How does SafeRoute work?");
  expect(signals.map(({ aborted }) => aborted)).toEqual([false]); // the first request goes on, without a second one
  expect(numbers()).toHaveLength(0);
  expect(inChat().getAllByText("How does SafeRoute work?")).toHaveLength(1);
  await act(async () => arrive(reply()));
  expect(inChat().getByText("It compares routes.")).toBeDefined();
  expect(numbers()).toHaveLength(0);

  send("How does SafeRoute work?"); // with an answer there, the same words are a new question
  await act(async () => arrive(reply()));
  expect(signals).toHaveLength(2);
  expect(inChat().getAllByText("It compares routes.")).toHaveLength(2);

  send("What is a hotspot?");
  await wait(300);
  send("What is a hotspot?");
  await wait(1_600);
  expect(numbers()).toHaveLength(0);
  await wait(200); // 2.1 seconds after the first press
  expect(numbers()).toHaveLength(contacts.length);
});

test("a quick second message does not take away an urgent one: the numbers show at once and stay", async () => {
  const late = new Map<string, (value: unknown) => void>();
  stubChat(({ message }) => new Promise((resolve) => late.set(message, resolve)));
  await openChat();
  const wait = sendAndCount("help me");
  await wait(500);
  expect(numbers()).toHaveLength(0);
  send("hello");
  expect(numbers()).toHaveLength(contacts.length);

  // The reply to the first one would have had the numbers, but it does not count any more.
  await act(async () => late.get("help me")!(reply({ kind: "urgent", reply: "The first answer" })));
  await act(async () => late.get("hello")!(reply({ reply: "The second answer" })));
  expect(inChat().getByText("The second answer")).toBeDefined();
  expect(inChat().queryByText("The first answer")).toBeNull();
  expect(numbers()).toHaveLength(contacts.length);
});

test.each(["Send", "Try again"])("%s brings the first number back into view when none is", async (button) => {
  let answer: (sent: Sent, signal: AbortSignal) => unknown = noNetwork;
  stubChat((...args) => answer(...args));
  const { user } = await openChat();
  let height = 300;
  const scroller = stubLayout({ firstNumberAt: () => 700, height: () => height });
  await ask(user, "I need the police");
  await inChat().findByText(/We could not reach SheRoute/);
  const press = () => user.click(inChat().getByRole("button", { name: button }));

  expect(numbersInView(300)).toContain(numbers()[0]);
  height = 200; // she makes the window smaller
  expect(numbersInView(200)).toEqual([]);
  await press();
  await inChat().findByText(/We could not reach SheRoute/);
  expect(numbersInView(200)).toContain(numbers()[0]);

  height = 500;
  scroller.scrollTop = 900; // the third number is in view, so nothing moves
  await press();
  await inChat().findByText(/We could not reach SheRoute/);
  expect(scroller.scrollTop).toBe(900);

  scroller.scrollTop = 0; // she reads further up, where the button is
  expect(numbersInView(500)).toEqual([]);
  await press();
  await inChat().findByText(/We could not reach SheRoute/); // it fails again
  expect(numbersInView(500)).toContain(numbers()[0]);

  scroller.scrollTop = 2_000; // or further down
  expect(numbersInView(500)).toEqual([]);
  answer = silence;
  await press();
  expect(inChat().getByText(/takes longer than usual/)).toBeDefined();
  expect(numbersInView(500)).toContain(numbers()[0]);
});

test.each(["late", "in time"])("an urgent reply that comes %s ends with a number in view", async (when) => {
  let answer: (sent: Sent, signal: AbortSignal) => unknown = () => reply({ kind: "fallback" });
  stubChat((...args) => answer(...args));
  await openChat();
  const scroller = stubLayout({ firstNumberAt: () => 700, height: () => 500 });
  const wait = sendAndCount("someone is behind my scooter");
  await wait(0);
  expect(numbersInView(500)).toContain(numbers()[0]);

  let arrive!: (value: unknown) => void;
  answer = () => new Promise((resolve) => (arrive = resolve));
  async function askAndScrollAway(question: string) {
    send(question);
    await wait(when === "late" ? 3_000 : 500);
    scroller.scrollTop = 0;
    expect(numbersInView(500)).toEqual([]);
  }
  await askAndScrollAway("he is still there");
  await act(async () => arrive(reply({ kind: "urgent" })));
  expect(numbersInView(500)).toContain(numbers()[0]);

  // Any other reply leaves the place where she reads.
  await askAndScrollAway("what is this page");
  await act(async () => arrive(reply()));
  expect(scroller.scrollTop).toBe(0);
});

test.each(["answer", "fallback", "urgent"] as const)(
  "%s: a late reply comes after the numbers, and she can go to it with one press",
  async (kind) => {
    let arrive!: (value: unknown) => void;
    stubChat(() => new Promise((resolve) => (arrive = resolve)));
    await openChat();
    const wait = sendAndCount("I need the police");
    await wait(3_000);
    const first = numbers()[0];
    const button = inChat().getByRole("button", { name: "Try again" });

    await act(async () => arrive(reply({ kind })));
    expect(numbers()).toHaveLength(contacts.length);
    expect(numbers()[0]).toBe(first);
    const answer = inChat().getByText("It compares routes.");
    expect(isBefore(numbers().at(-1)!, answer)).toBe(true);
    expect(inChat().queryByText(/takes longer than usual/)).toBeNull();
    expect(button.isConnected).toBe(true); // nothing above the numbers goes away, so they do not move
    expect(button.textContent).toBe("Read the answer");
    fireEvent.click(button);
    expect(document.activeElement).toBe(answer);
  },
);

test.each(["no answer after ten seconds", "an urgent reply after three"])(
  "%s: the numbers keep their place and the focus, and are not announced again",
  async (change) => {
    let arrive!: (value: unknown) => void;
    const isUrgent = change.startsWith("an urgent");
    stubChat((...args) => (isUrgent ? new Promise((resolve) => (arrive = resolve)) : silence(...args)));
    await openChat();
    const scroller = stubLayout({
      // The new sentence has one more line.
      firstNumberAt: () => (/takes longer than usual/.test(chat().textContent) ? 700 : 724),
      height: () => 500,
    });
    const wait = sendAndCount("I need the police");
    await wait(3_000);
    const first = numbers()[0]!;
    first.focus();
    const placeBefore = first.getBoundingClientRect().top;
    expect(placeBefore + 48).toBeLessThan(500);

    const added: string[] = [];
    const observer = new MutationObserver((records) => {
      for (const { addedNodes } of records) for (const node of addedNodes) added.push(node.textContent ?? "");
    });
    observer.observe(inChat().getByRole("log"), { childList: true, subtree: true });
    if (isUrgent) await act(async () => arrive(reply({ kind: "urgent" })));
    else await wait(7_500);
    observer.disconnect();

    expect(inChat().queryByText(/takes longer than usual/)).toBeNull();
    expect(document.activeElement).toBe(first);
    expect(added.join()).not.toContain(contacts[0]!.name);
    expect(scroller.scrollTop).toBeGreaterThan(0);
    expect(first.getBoundingClientRect().top).toBe(placeBefore);
  },
);

test("an answer that comes at the moment when the two seconds end is not lost", async () => {
  let arrive!: (value: unknown) => void;
  stubChat(() => new Promise((resolve) => (arrive = resolve)));
  await openChat();
  const wait = sendAndCount("How does SafeRoute work?");
  await wait(1_900);
  await act(async () => {
    arrive(reply());
    for (let i = 0; i < 5; i++) await new Promise((resolve) => setImmediate(resolve)); // the reply is read
    vi.advanceTimersByTime(200); // and React has not shown it yet
  });
  expect(inChat().getByText("It compares routes.")).toBeDefined();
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
  stubChat(() => reply({ links: [{ label: "Safety Map", path: "/app/uk-map" }] }));
  const { user, router } = renderApp("/", { width: "phone", browserHistory: true });
  await act(() => router.navigate("/app/route"));
  await user.click(await openButton());
  await ask(user, "What does the map show?");
  await user.click(await inChat().findByRole("link", { name: "Safety Map" }));
  expect(screen.queryByRole("dialog")).toBeNull();
  await waitFor(() => expect(router.state.location.pathname).toBe("/app/uk-map"));
  await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("heading", { level: 1 })));
  window.history.back();
  await waitFor(() => expect(router.state.location.pathname).toBe("/app/route"));
  expect(window.location.pathname).toBe("/app/route");
  window.history.back();
  await waitFor(() => expect(router.state.location.pathname).toBe("/"));
});

test("a tablet is turned while the emergency numbers are over the chat: Back closes the numbers first", async () => {
  stubChat(() => reply());
  const { user, setWidth } = await openChat("/app/route", { browserHistory: true });
  await user.click(screen.getByRole("button", { name: "Emergency" }));
  act(() => setWidth("phone")); // now the chat covers the page
  window.history.back();
  await waitFor(() => expect(screen.queryByRole("dialog", { name: "Emergency numbers" })).toBeNull());
  expect(chat()).toBeDefined();
  window.history.back();
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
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

test("on a phone, a number that was in view is in view again when the keyboard opens and when it closes", async () => {
  const viewport = Object.assign(new EventTarget(), { scale: 1, offsetTop: 0, height: 640 });
  vi.stubGlobal("visualViewport", viewport);
  stubChat(() => reply({ kind: "fallback", reply: "I do not know." }));
  const { user } = await openChat("/app/route", { width: "phone", touch: true });
  // The box and the row with Emergency take 130 px.
  const height = () => parseFloat(chat().parentElement!.style.height) - 130;
  const scroller = stubLayout({ firstNumberAt: () => 400, height });
  await ask(user, "someone is behind my scooter");
  await inChat().findByText("I do not know.");
  const inView = () => numbersInView(height());
  function setHeight(px: number) {
    viewport.height = px;
    viewport.dispatchEvent(new Event("resize"));
  }
  const first = numbers()[0]!;
  expect(inView()).toContain(first);

  setHeight(370);
  expect(inView()).toContain(first);
  setHeight(170); // a phone on its side: 40 px are left, so no number fits
  expect(inView()).toEqual([]);
  setHeight(150);
  setHeight(640);
  expect(inView()).toContain(first);

  scroller.scrollTop = 580; // she reads further down, where the third number is the first one in view
  setHeight(370);
  setHeight(640);
  expect(inView()).toContain(numbers()[2]);

  scroller.scrollTop = 2_000; // with no number in view, the chat stays where she reads
  setHeight(370);
  expect(scroller.scrollTop).toBe(2_000);
});

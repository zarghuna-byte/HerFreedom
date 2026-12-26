import { QueryClientProvider } from "@tanstack/react-query";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { type ComponentProps, createRef, useState } from "react";
import { expect, onTestFinished, test, vi } from "vitest";

import { changeAccount } from "../../hooks/useMe";
import { createQueryClient } from "../../services/query-client";
import { type Place, PlaceSearch } from "./PlaceSearch";

const place = (id: string, values: Partial<Place> = {}): Place => ({
  id,
  kind: "university",
  name: "University of Peshawar",
  name_en: null,
  name_ur: null,
  lat: 34.0,
  lon: 71.5,
  near_area: null,
  near_place: null,
  ...values,
});

const TWO_PLACES = [
  place("way-1", { near_area: "Rahatabad" }),
  place("way-2", { kind: "bus_station", near_area: "Tehkal", name_ur: "پشاور یونیورسٹی" }),
];

/** Answers each search with what `answer` returns for its text. */
function renderSearch(
  answer: (q: string) => Place[] | Response | Promise<Place[] | Response> = () => TWO_PLACES,
  props: Partial<ComponentProps<typeof PlaceSearch>> = {},
) {
  const fetchMock = vi.fn<typeof fetch>(async (url) => {
    const reply = await answer(new URL(String(url), "http://test").searchParams.get("q")!);
    return reply instanceof Response ? reply : Response.json(reply);
  });
  vi.stubGlobal("fetch", fetchMock);
  Element.prototype.scrollIntoView = () => {}; // jsdom cannot scroll
  onTestFinished(() => void vi.unstubAllGlobals());

  const client = createQueryClient();
  const onSelect = vi.fn();
  const { unmount } = render(
    <QueryClientProvider client={client}>
      <PlaceSearch label="Search for a place" onSelect={onSelect} nearHint="Use the types to see what is close." {...props} />
      <button type="button">After the search</button>
    </QueryClientProvider>,
  );
  const input = screen.getByRole<HTMLInputElement>("combobox", { name: "Search for a place" });
  return { client, fetchMock, input, onSelect, unmount, user: userEvent.setup() };
}

const status = () => screen.getByRole("status").textContent;
const longerThanThePause = () => act(() => new Promise((resolve) => setTimeout(resolve, 400)));

/** A page that keeps the text itself, with a list of everything it hears from the field. */
function renderInPage(start = "") {
  const heard: unknown[] = [];
  function Page() {
    const [text, setText] = useState(start);
    return (
      <>
        <PlaceSearch
          label="From"
          text={text}
          onTextChange={(next) => {
            heard.push(next);
            setText(next);
          }}
          onSelect={({ id }) => heard.push({ id })}
        />
        <button type="button" onClick={() => setText("Tehkal")}>
          Set
        </button>
        <button type="button" onClick={() => setText("")}>
          Clear
        </button>
      </>
    );
  }
  const fetchMock = vi.fn<typeof fetch>(async () => Response.json(TWO_PLACES));
  vi.stubGlobal("fetch", fetchMock);
  Element.prototype.scrollIntoView = () => {}; // jsdom cannot scroll
  onTestFinished(() => void vi.unstubAllGlobals());
  render(
    <QueryClientProvider client={createQueryClient()}>
      <Page />
    </QueryClientProvider>,
  );
  const input = screen.getByRole<HTMLInputElement>("combobox", { name: "From" });
  const press = (name: string) => user.click(screen.getByRole("button", { name }));
  const user = userEvent.setup();
  return { fetchMock, heard, input, press, user };
}

test("a search starts after two letters and a short pause, with the last text only", async () => {
  const { fetchMock, input, user } = renderSearch();
  await user.type(input, " u ");
  await act(() => new Promise((resolve) => setTimeout(resolve, 400)));
  expect(fetchMock).not.toHaveBeenCalled();

  await user.clear(input);
  await user.type(input, "uni & co");
  await screen.findAllByRole("option");
  expect(fetchMock.mock.calls.map(([url]) => url)).toEqual(["/api/places/search?q=uni+%26+co"]);
});

test("an older text and a left page leave no search in memory", async () => {
  const { client, input, unmount, user } = renderSearch();
  const texts = () => client.getQueryCache().getAll().map(({ queryKey }) => queryKey[1]);
  await user.type(input, "uni");
  await screen.findAllByRole("option");
  await user.type(input, "versity");
  await screen.findAllByRole("option");
  await waitFor(() => expect(texts()).toEqual(["university"]));
  unmount();
  await waitFor(() => expect(texts()).toEqual([]));
});

test("each result says what it is and where it is, because names repeat", async () => {
  const { input, user } = renderSearch(() => [...TWO_PLACES, place("way-3", { kind: "neighbourhood" })]);
  await user.type(input, "uni");
  const options = await screen.findAllByRole("option");
  expect(options[0]!.textContent).toContain("University, in or near Rahatabad");
  expect(options[1]!.textContent).toContain("Bus station, in or near Tehkal");
  expect(options[2]!.textContent).toMatch(/Neighbourhood$/);
  expect(status()).toContain("3 places found");
  expect(document.body.textContent).not.toMatch(/closest|nearest/i);
});

test("the arrow keys and Enter choose a result", async () => {
  const { fetchMock, input, onSelect, user } = renderSearch();
  await user.type(input, "uni");
  const [first, second] = await screen.findAllByRole("option");
  const list = screen.getByRole("listbox");
  expect(input.getAttribute("aria-expanded")).toBe("true");
  expect(input.getAttribute("aria-controls")).toBe(list.id);
  expect(input.getAttribute("aria-activedescendant")).toBeNull();

  await user.keyboard("{ArrowDown}{ArrowDown}");
  expect(input.getAttribute("aria-activedescendant")).toBe(second!.id);
  expect(second!.getAttribute("aria-selected")).toBe("true");
  await user.keyboard("{ArrowDown}"); // goes round
  expect(first!.getAttribute("aria-selected")).toBe("true");
  await user.keyboard("{ArrowUp}{Enter}");

  expect(onSelect).toHaveBeenCalledExactlyOnceWith(TWO_PLACES[1]);
  expect(input.value).toBe("University of Peshawar");
  expect(screen.queryByRole("listbox")).toBeNull();
  expect(input.getAttribute("aria-expanded")).toBe("false");
  expect(document.activeElement).toBe(input);

  // The name of the chosen place is not a new question.
  await act(() => new Promise((resolve) => setTimeout(resolve, 400)));
  expect(fetchMock).toHaveBeenCalledTimes(1);
});

test("a press chooses a result", async () => {
  const { input, onSelect, user } = renderSearch();
  await user.type(input, "uni");
  await user.click((await screen.findAllByRole("option"))[0]!);
  expect(onSelect).toHaveBeenCalledExactlyOnceWith(TWO_PLACES[0]);
});

test("Escape closes the results and keeps the text, and the down arrow opens them again", async () => {
  const { input, onSelect, user } = renderSearch();
  await user.type(input, "uni");
  await screen.findByRole("listbox");
  await user.keyboard("{Escape}");
  expect(screen.queryByRole("listbox")).toBeNull();
  expect(input.value).toBe("uni");
  await user.keyboard("{Enter}");
  expect(onSelect).not.toHaveBeenCalled();
  await user.keyboard("{ArrowDown}");
  expect(screen.getByRole("listbox")).toBeDefined();
});

test("moving on with Tab closes the results and keeps the text", async () => {
  const { input, user } = renderSearch();
  await user.type(input, "uni");
  await screen.findByRole("listbox");
  await user.tab();
  expect(document.activeElement).toBe(screen.getByRole("button", { name: "After the search" }));
  expect(screen.queryByRole("listbox")).toBeNull();
  expect(input.value).toBe("uni");
});

test("a late answer to an older text is ignored", async () => {
  let answerOld!: (places: Place[]) => void;
  const { fetchMock, input, user } = renderSearch((q) =>
    q === "uni" ? new Promise((resolve) => (answerOld = resolve)) : [place("way-9", { name: "Saddar" })],
  );
  await user.type(input, "uni");
  await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
  await user.clear(input);
  await user.type(input, "saddar");
  await screen.findByText("Saddar");
  await act(async () => answerOld(TWO_PLACES));
  expect(screen.getAllByRole("option")).toHaveLength(1);
  expect(screen.queryByText("University of Peshawar")).toBeNull();
});

test("old results go away as soon as the text changes", async () => {
  const { input, user } = renderSearch((q) => (q === "uni" ? TWO_PLACES : new Promise(() => {})));
  await user.type(input, "uni");
  await screen.findAllByRole("option");
  await user.type(input, "x");
  expect(screen.queryAllByRole("option")).toEqual([]);
  expect(status()).toBe("Searching");
});

test("nothing found says so and says what to try", async () => {
  const { input, user } = renderSearch(() => []);
  await user.type(input, "zzz");
  await waitFor(() => expect(status()).toContain("Nothing found"));
  expect(status()).toContain("Try another spelling");
  expect(screen.queryByRole("listbox")).toBeNull();
  expect(input.getAttribute("aria-expanded")).toBe("false");
});

test("a failed search says so, keeps the text and can be tried again", async () => {
  let works = false;
  const { input, user } = renderSearch(() => {
    if (!works) throw new TypeError("Failed to fetch");
    return TWO_PLACES;
  });
  await user.type(input, "uni");
  const alert = await screen.findByRole("alert");
  expect(alert.textContent).toContain("We could not reach SheRoute.");
  expect(input.value).toBe("uni");

  await user.click(screen.getByRole("button", { name: "After the search" }));
  expect(screen.getByRole("alert")).toBe(alert); // it stays, so nothing moves under her finger

  works = true;
  await user.click(screen.getByRole("button", { name: "Search again" }));
  expect(document.activeElement).toBe(input);
  expect(await screen.findAllByRole("option")).toHaveLength(2);
  expect(screen.queryByRole("alert")).toBeNull();
});

test("Urdu reads from right to left in the field and in the results", async () => {
  const { input, user } = renderSearch(() => [place("way-1", { name: "ہسپتال", name_en: "Hospital" }), TWO_PLACES[1]!]);
  expect(input.dir).toBe("auto");
  await user.type(input, "ہسپتال");
  await screen.findAllByRole("option");
  expect(screen.getByText("ہسپتال").dir).toBe("auto");
  const urduName = screen.getByText("پشاور یونیورسٹی");
  expect([urduName.dir, urduName.lang]).toEqual(["auto", "ur"]);
});

test.each(["hospital near me", "nearest police", "qareeb haspatal", "قریب ہسپتال"])(
  "%s: the field says that it finds places by name",
  async (text) => {
    const { input, user } = renderSearch();
    await user.type(input, "hospital");
    expect(screen.queryByText("Use the types to see what is close.")).toBeNull();
    await user.clear(input);
    await user.type(input, text);
    expect(screen.getByText("Use the types to see what is close.")).toBeDefined();
  },
);

test("the text stays when all loaded data is forgotten", async () => {
  const { client, input, user } = renderSearch();
  await user.type(input, "uni");
  await screen.findAllByRole("option");
  await act(async () => changeAccount(client, null));
  expect(input.value).toBe("uni");
  expect(within(await screen.findByRole("listbox")).getAllByRole("option")).toHaveLength(2);
});

test("a page that keeps the text hears every edit, the chosen name before the place, and an edit after it", async () => {
  const { heard, input, user } = renderInPage();
  await user.type(input, "un");
  await user.click((await screen.findAllByRole("option"))[0]!);
  expect(input.value).toBe("University of Peshawar");
  expect(heard).toEqual(["u", "un", "University of Peshawar", { id: "way-1" }]);
  await user.type(input, "!");
  expect(heard.at(-1)).toBe("University of Peshawar!");
});

test("a text that the page sets is shown, and it is searched only when she types", async () => {
  const { fetchMock, input, press, user } = renderInPage("Saddar");
  expect(input.value).toBe("Saddar");
  await user.click(input);
  await user.keyboard("{ArrowDown}");
  await longerThanThePause();
  await press("Set");
  expect(input.value).toBe("Tehkal");
  await user.click(input);
  await longerThanThePause();
  expect(fetchMock).not.toHaveBeenCalled();
  expect(status()).toBe("");

  await user.type(input, "x");
  await screen.findAllByRole("option");
  expect(fetchMock.mock.calls.map(([url]) => url)).toEqual(["/api/places/search?q=Tehkalx"]);
});

test("a page can clear the field, and the results go away with the text", async () => {
  const { input, press, user } = renderInPage();
  await user.type(input, "uni");
  await screen.findAllByRole("option");
  await press("Clear");
  expect(input.value).toBe("");
  expect(screen.queryByRole("listbox")).toBeNull();
  expect(status()).toBe("");
  await press("Set");
  await longerThanThePause();
  expect(screen.queryByRole("listbox")).toBeNull();
});

test("a hint and an error belong to the field, as in a form", async () => {
  const inputRef = createRef<HTMLInputElement>();
  const { input } = renderSearch(undefined, {
    hint: "A bazaar or a road is enough.",
    error: "Choose a place from the list.",
    inputRef,
  });
  expect(input.getAttribute("aria-invalid")).toBe("true");
  const description = input.getAttribute("aria-describedby")!.split(" ").map((id) => document.getElementById(id)!.textContent);
  expect(description).toEqual(["A bazaar or a road is enough.", "Choose a place from the list."]);
  expect(inputRef.current).toBe(input);
});

test("a form that brings her back to the field shows her the places again, under the words of the error", async () => {
  const inputRef = createRef<HTMLInputElement>();
  const { input, user } = renderSearch(undefined, { error: "Choose a place from the list.", inputRef });
  await user.type(input, "uni");
  await screen.findByRole("listbox");
  await user.click(screen.getByRole("button", { name: "After the search" })); // such as "Send"
  expect(screen.queryByRole("listbox")).toBeNull();
  act(() => inputRef.current!.focus());
  const error = screen.getByText("Choose a place from the list.");
  expect(error.compareDocumentPosition(screen.getByRole("listbox"))).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
  await user.keyboard("{Escape}{ArrowDown}");
  expect(screen.getByRole("listbox")).toBeDefined();
});

test("coming back to a place that she chose asks nothing", async () => {
  const { fetchMock, input, user } = renderSearch();
  await user.type(input, "uni");
  await user.click((await screen.findAllByRole("option"))[0]!);
  await user.tab();
  await user.tab({ shift: true });
  expect(document.activeElement).toBe(input);
  await longerThanThePause();
  expect(fetchMock).toHaveBeenCalledTimes(1);
  expect(screen.queryByRole("listbox")).toBeNull();
});

test("without a hint and an error the field has no description", () => {
  const { input } = renderSearch();
  expect(input.getAttribute("aria-describedby")).toBeNull();
  expect(input.getAttribute("aria-invalid")).toBeNull();
});

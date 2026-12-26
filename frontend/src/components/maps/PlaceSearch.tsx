import { useQuery } from "@tanstack/react-query";
import { type KeyboardEvent, type ReactNode, type Ref, useEffect, useId, useState } from "react";

import { api, type ApiError } from "../../services/api";
import type { components } from "../../services/api-types";
import { Button } from "../common/Button";
import { Icon } from "../common/Icon";
import { PlaceName } from "../common/PlaceName";

export type Place = components["schemas"]["PlaceOut"];

const MIN_LETTERS = 2;
const PAUSE_MS = 300;

/** Words that ask for something close by. The search cannot do that: it finds places by their name. */
const ASKS_FOR_NEAR = /\b(near|nearby|nearest|closest|close to me|around me|qareeb|kareeb|paas)\b|قریب|پاس/i;

type PlaceSearchProps = {
  label: string;
  /** The place the user chose. The field shows its name from then on. */
  onSelect: (place: Place) => void;
  /**
   * For a page that keeps the text itself, for example in a form. Without it the field keeps its own text.
   * A text that the page sets is not searched until the user types.
   */
  text?: string;
  /**
   * Every edit, and the name of a place that was chosen, just before `onSelect`. So a page can forget its place here:
   * after an edit the text and the place no longer belong together.
   */
  onTextChange?: (text: string) => void;
  /** What to use instead when the text asks for something close by, such as "hospital near me". */
  nearHint?: ReactNode;
  hint?: ReactNode;
  error?: string;
  inputRef?: Ref<HTMLInputElement>;
};

/** A field that finds places in Peshawar by name, in English or Urdu. The best match of the name is first. */
export function PlaceSearch({
  label,
  onSelect,
  text: textOfPage,
  onTextChange,
  nearHint,
  hint,
  error,
  inputRef,
}: PlaceSearchProps) {
  const id = useId();
  const [text, setText] = useState(textOfPage ?? "");
  const [source, setSource] = useState<"typed" | "chosen" | "page">("page"); // only a typed text is searched
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  if (textOfPage !== undefined && textOfPage !== text) {
    setText(textOfPage);
    setSource("page");
    setOpen(false);
  }

  const typed = text.trim();
  const isAsking = typed.length >= MIN_LETTERS && source === "typed";
  const q = useAfterPause(typed);
  const search = useQuery<Place[], ApiError>({
    queryKey: ["places", q],
    queryFn: ({ signal }) => api.get(`/api/places/search?${new URLSearchParams({ q })}`, { signal }),
    enabled: isAsking && q === typed,
    staleTime: Infinity, // the map data does not change while the page is open
    gcTime: 0, // what she searched for does not stay in memory for the next person
    meta: { public: true },
  });
  // The answer belongs to `q`. While that is an older text, there is nothing to show.
  const { data: places, error: searchError } = isAsking && q === typed ? search : {};
  const isShown = open && !!places?.length;
  const optionId = (index: number) => `${id}-option-${index}`;

  useEffect(() => {
    if (isShown && active >= 0) document.getElementById(`${id}-option-${active}`)?.scrollIntoView({ block: "nearest" });
  }, [id, isShown, active]);

  function change(next: string, nextSource: typeof source) {
    setText(next);
    setSource(nextSource);
    onTextChange?.(next);
  }

  function choose(place: Place) {
    change(place.name_en ?? place.name, "chosen");
    setOpen(false);
    onSelect(place);
  }

  function reopen() {
    if (source === "chosen") setSource("typed");
    setOpen(true);
  }

  function onKeyDown(event: KeyboardEvent) {
    if (event.nativeEvent.isComposing) return;
    const step = { ArrowDown: 1, ArrowUp: -1 }[event.key];
    if (step) {
      event.preventDefault();
      reopen();
      if (isShown) setActive(active < 0 && step < 0 ? places.length - 1 : (active + step + places.length) % places.length);
    } else if (event.key === "Enter") {
      event.preventDefault(); // the field can be inside a form
      const place = isShown && places[active];
      if (place) choose(place);
    } else if (event.key === "Escape" && open) {
      event.preventDefault(); // only the results close, not a dialog around the field
      setOpen(false);
    }
  }

  return (
    <div>
      <label htmlFor={id} className="mb-1.5 block font-semibold">
        {label}
      </label>
      {hint && (
        <p id={`${id}-hint`} className="mb-1.5 text-sm">
          {hint}
        </p>
      )}
      <div className="relative">
        <input
          ref={inputRef}
          id={id}
          role="combobox"
          aria-expanded={isShown}
          aria-controls={`${id}-list`}
          aria-autocomplete="list"
          aria-activedescendant={isShown && active >= 0 ? optionId(active) : undefined}
          aria-describedby={[hint && `${id}-hint`, error && `${id}-error`].filter(Boolean).join(" ") || undefined}
          aria-invalid={error ? true : undefined}
          type="text"
          dir="auto"
          autoComplete="off"
          spellCheck={false}
          enterKeyHint="search"
          maxLength={100}
          value={text}
          onChange={(event) => {
            change(event.target.value, "typed");
            setActive(-1);
            setOpen(true);
          }}
          // Also when a form brings her back here with an error. A place that she chose is no question to ask again.
          onFocus={() => source === "typed" && setOpen(true)}
          onClick={reopen}
          onKeyDown={onKeyDown}
          // Without a next element, only the keyboard of a phone went away, and she still reads the results.
          // The messages below stay in any case: if they went away now, a press on the map would miss.
          onBlur={(event) => event.relatedTarget && setOpen(false)}
          className="min-h-11 w-full rounded-control border border-plum bg-white px-3 py-2 text-base text-plum aria-invalid:border-2 aria-invalid:border-red"
        />
        {error && ( // here, so that the list opens under it and does not cover it
          <p id={`${id}-error`} className="mt-1.5 flex items-start gap-1.5 text-sm font-semibold text-red">
            <Icon name="alert" />
            {error}
          </p>
        )}
        {isShown && (
          <ul
            id={`${id}-list`}
            role="listbox"
            aria-label="Places found"
            className="absolute inset-x-0 top-full z-10 mt-1 max-h-72 overflow-y-auto rounded-control border border-rose bg-white p-1 shadow-raised"
          >
            {places.map((place, index) => (
              <li
                key={place.id}
                id={optionId(index)}
                role="option"
                aria-selected={index === active}
                onMouseDown={(event) => event.preventDefault()} // the focus stays in the field
                onClick={() => choose(place)}
                className="cursor-pointer rounded-badge px-3 py-2 hover:bg-pearl aria-selected:bg-blush"
              >
                <Result place={place} />
              </li>
            ))}
          </ul>
        )}
      </div>
      <p role="status" className={places?.length ? "sr-only" : "mt-1.5 text-sm empty:mt-0"}>
        {!isAsking || searchError
          ? ""
          : !places
            ? "Searching"
            : places.length
              ? `${places.length} ${places.length === 1 ? "place" : "places"} found. Choose one with the arrow keys and Enter.`
              : `Nothing found for “${typed}”. Try another spelling, or a larger place such as a bazaar or a road.`}
      </p>
      {searchError && (
        <div className="mt-1.5 rounded-control bg-amber-soft px-3 py-2 text-sm text-amber">
          <p role="alert">The search did not work. {searchError.message}</p>
          <Button
            variant="quiet"
            className="-ml-4 text-amber!"
            onClick={() => {
              document.getElementById(id)?.focus(); // this button goes away
              setOpen(true);
              void search.refetch();
            }}
          >
            Search again
          </Button>
        </div>
      )}
      {nearHint && ASKS_FOR_NEAR.test(text) && <p className="mt-1.5 text-sm">{nearHint}</p>}
    </div>
  );
}

function Result({ place }: { place: Place }) {
  const kind = place.kind.replaceAll("_", " ");
  return (
    <>
      <span className="block font-semibold">
        <PlaceName name={place.name} nameEn={place.name_en} />
      </span>
      {place.name_ur && place.name_ur !== place.name && (
        <span className="block">
          <span dir="auto" lang="ur">
            {place.name_ur}
          </span>
        </span>
      )}
      <span className="block text-sm">
        {kind.charAt(0).toUpperCase() + kind.slice(1)}
        {place.near_area && `, in or near ${place.near_area}`}
      </span>
    </>
  );
}

/** The text, once it has not changed for a moment. */
function useAfterPause(text: string): string {
  const [settled, setSettled] = useState(text);
  useEffect(() => {
    const timer = setTimeout(() => setSettled(text), PAUSE_MS);
    return () => clearTimeout(timer);
  }, [text]);
  return settled;
}

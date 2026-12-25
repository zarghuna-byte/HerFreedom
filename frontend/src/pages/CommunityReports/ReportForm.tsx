import type { Map as LeafletMap } from "leaflet";
import { type FormEvent, useRef, useState } from "react";
import { flushSync } from "react-dom";

import { Button } from "../../components/common/Button";
import { EmergencyContactList } from "../../components/common/EmergencyPanel";
import { Field } from "../../components/common/Field";
import { Icon } from "../../components/common/Icon";
import { lazyMap, MapSlot } from "../../components/maps/MapSlot";
import { PlaceSearch } from "../../components/maps/PlaceSearch";
import { api, type ApiError } from "../../services/api";
import type { components } from "../../services/api-types";
import { isInside, PESHAWAR, type Point, snapToCell } from "../../services/area";
import { CATEGORIES, type Category, keysOf, TIME_BANDS, type TimeBand } from "../../services/reports";
import { Choice } from "./Choice";

type NewReport = components["schemas"]["NewReport"];

const CellMap = lazyMap(() => import("../../components/maps/CellMap"));

const NO_NAMES = "Do not include names, phone numbers or number plates.";
const MAX_DESCRIPTION = 1000;
const MAX_SUPPORTING_TEXT = 500;

const CATEGORY_OPTIONS = keysOf(CATEGORIES).map((value) => ({ value, ...CATEGORIES[value] }));
const BAND_OPTIONS = keysOf(TIME_BANDS).map((value) => ({
  value,
  label: TIME_BANDS[value].label,
  hint: TIME_BANDS[value].hours,
}));

type Answers = {
  category: Category | null;
  /** Only the cell. The point that she pressed is never kept. `name` is the place that she searched for. */
  place: { cell: Point; name: string | null } | null;
  /** What the search field shows. */
  placeText: string;
  day: string;
  timeBand: TimeBand | null;
  description: string;
  supportingText: string;
  extraNotes: string;
};

const NOTHING: Answers = {
  category: null,
  place: null,
  placeText: "",
  day: "",
  timeBand: null,
  description: "",
  supportingText: "",
  extraNotes: "",
};

export const SEND_HEADING = "send-heading";

/**
 * The answers are kept here and nowhere else: not in storage, not in the address and not in the memory of
 * TanStack Query. They stay while anything around them fails, and are gone when the report is sent or she leaves.
 */
export function ReportForm({ onSent }: { onSent: (message: string, category: Category) => void }) {
  const [answers, setAnswers] = useState(NOTHING);
  const [atEdge, setAtEdge] = useState(false);
  const [checked, setChecked] = useState(false);
  const [sending, setSending] = useState(false);
  const [failure, setFailure] = useState<ApiError | null>(null);
  const [map, setMap] = useState<LeafletMap | null>(null); // null until the file of the map is here
  const sendButton = useRef<HTMLButtonElement>(null);
  const change = (changes: Partial<Answers>) => setAnswers((before) => ({ ...before, ...changes }));
  const problems = checked ? problemsOf(answers) : {};

  function choosePlace(point: Point, name: string | null) {
    const cell = snapToCell(point);
    const covered = isInside(cell, PESHAWAR); // the server asks the same about the cell
    setAtEdge(!covered);
    // After a press on the map, the name of another place must not stay in the search field.
    change({ place: covered ? { cell, name } : null, placeText: name ?? "" });
  }

  /** A place from the search goes with its name. As soon as she edits the name, nothing is chosen any more. */
  function changePlaceText(placeText: string) {
    setAtEdge(false);
    setAnswers((before) => {
      const isEdited = !!before.place?.name && before.place.name !== placeText;
      return { ...before, placeText, place: isEdited ? null : before.place };
    });
  }

  async function send(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (sending) return;
    if (Object.keys(problemsOf(answers)).length > 0) {
      const form = event.currentTarget;
      flushSync(() => setChecked(true));
      form.querySelector<HTMLElement>("[data-wrong] input, [aria-invalid=true]:is(input, textarea)")!.focus();
      return;
    }
    sendButton.current!.focus(); // the fields cannot hold the focus while they are closed
    setSending(true);
    setFailure(null);
    try {
      const { message } = await api.post<components["schemas"]["ReportReceived"]>("/api/reports", bodyOf(answers));
      onSent(message, answers.category!);
    } catch (error) {
      setFailure(error as ApiError);
      setSending(false);
    }
  }

  return (
    // The browser must not offer these answers to the next person who uses it.
    <form noValidate autoComplete="off" onSubmit={send} aria-labelledby={SEND_HEADING}>
      <h2 id={SEND_HEADING} tabIndex={-1} className="scroll-mt-6 text-2xl">
        Send a report
      </h2>
      <p className="mt-2">
        You do not need an account. A report is not linked to one either, also when you are signed in. SheRoute does not
        save who sent it.
      </p>

      {/* Closed while the report is on its way. A change now would not be in it. */}
      <div inert={sending} className="mt-6 space-y-8">
        <div>
          <Choice
            name="category"
            label="What is it about?"
            options={CATEGORY_OPTIONS}
            value={answers.category}
            onChange={(category) => change({ category })}
            error={problems.category}
          />
          {answers.category === "street_harassment" && (
            <div className="mt-3 rounded-control bg-pearl p-4">
              <p>You do not have to finish this report to get support.</p>
              <details className="group">
                <summary className="flex min-h-11 w-fit cursor-pointer list-none items-center gap-2 rounded-control font-semibold underline decoration-berry decoration-2 underline-offset-4 [&::-webkit-details-marker]:hidden">
                  Show support contacts
                  <Icon name="chevron" className="group-open:rotate-180" />
                </summary>
                <EmergencyContactList />
              </details>
            </div>
          )}
        </div>

        <div role="group" aria-labelledby="where-heading">
          <h3 id="where-heading" className="text-lg">
            Where did it happen?
          </h3>
          <p className="mb-3 text-sm">Choose where it happened, not where you are now.</p>
          <PlaceSearch
            label="Search for a place in Peshawar"
            nearHint={`This search finds places by name.${map ? " You can also press the place on the map." : ""}`}
            text={answers.placeText}
            onTextChange={changePlaceText}
            onSelect={({ lat, lon, name, name_en }) => choosePlace({ lat, lon }, name_en ?? name)}
            error={problems.place && `Choose a place from the search${map ? ", or press on the map" : ""}.`}
          />
          <p className={`mt-3 mb-2 text-sm ${map ? "" : "invisible"}`}>You can also press on the map.</p>
          <MapSlot>
            <CellMap
              ref={setMap}
              label="Map to choose the place"
              cell={answers.place?.cell ?? null}
              onPick={(point) => choosePlace(point, null)}
              picturesFailedHint="The search still works."
            />
          </MapSlot>
          <div role="status" className="mt-3 empty:mt-0">
            {answers.place && (
              <div className="rounded-control bg-blush px-4 py-3">
                <p className="font-semibold">
                  Chosen: the square{" "}
                  {answers.place.name ? (
                    <>
                      around <span dir="auto">{answers.place.name}</span>
                    </>
                  ) : (
                    "that you pressed on the map"
                  )}
                </p>
                <p className="text-sm">
                  It is about 250 m on each side. Only this square is sent with your report, not the exact point.
                  {map && " Look at the map to see if it is the right one."}
                </p>
              </div>
            )}
            {atEdge && (
              <p className="rounded-control bg-amber-soft px-4 py-3 text-amber">
                This point is at the edge of the area that SheRoute covers. Choose one a little further inside.
              </p>
            )}
          </div>
        </div>

        <div role="group" aria-labelledby="when-heading" className="space-y-4">
          <h3 id="when-heading" className="text-lg">
            When did it happen?
          </h3>
          <Field
            type="date"
            label="Day"
            className="max-w-60"
            {...lastTwelveMonths()}
            value={answers.day}
            onChange={(event) => change({ day: event.target.value })}
            error={problems.day}
          />
          <Choice
            name="time_band"
            label="Part of the day"
            hint="SheRoute does not need the exact time. After midnight, choose the new day."
            options={BAND_OPTIONS}
            value={answers.timeBand}
            onChange={(timeBand) => change({ timeBand })}
            error={problems.timeBand}
          />
        </div>

        <div role="group" aria-labelledby="more-heading" className="space-y-4">
          <div>
            <h3 id="more-heading" className="text-lg">
              Do you want to add something?
            </h3>
            <p className="text-sm">
              Only moderators read these two texts. They are never shown to the public, and they are erased 30 days after
              the decision, or after 90 days without one.
            </p>
          </div>
          {/* No spelling check: some browsers send the text to their maker for it. */}
          <Field
            as="textarea"
            rows={5}
            dir="auto"
            spellCheck={false}
            label="What happened (optional)"
            hint={NO_NAMES}
            value={answers.description}
            onChange={(event) => change({ description: event.target.value })}
            error={problems.description}
          />
          <Field
            as="textarea"
            rows={3}
            dir="auto"
            spellCheck={false}
            label="Supporting details (optional)"
            hint={`For example, how often it happens or since when. ${NO_NAMES}`}
            value={answers.supportingText}
            onChange={(event) => change({ supportingText: event.target.value })}
            error={problems.supportingText}
          />
        </div>

        {/* A trap for bots, which fill in every field. The server drops a report that has something here. */}
        <div hidden>
          <Field
            name="extra_notes"
            label="Extra notes. Leave this empty."
            tabIndex={-1}
            autoComplete="off"
            value={answers.extraNotes}
            onChange={(event) => change({ extraNotes: event.target.value })}
          />
        </div>
      </div>

      <div className="mt-8 space-y-4 border-t border-rose pt-6">
        <p className="text-sm">
          If a moderator approves your report, everyone can see its kind, the square, the month, the part of the day and
          whether it is verified. Only moderators see the day.
        </p>
        {failure && (
          <div role="alert" className="flex gap-3 rounded-control bg-amber-soft p-4 text-amber">
            <Icon name="alert" className="mt-0.5" />
            <div className="space-y-1">
              <FailureText failure={failure} />
              <p>Everything you typed is still here.</p>
            </div>
          </div>
        )}
        <Button ref={sendButton} type="submit" busy={sending} className="w-full sm:w-auto sm:min-w-60">
          Send report
        </Button>
      </div>
    </form>
  );
}

function FailureText({ failure }: { failure: ApiError }) {
  const refused = failure.status >= 400 && failure.status < 500;
  if (refused) return <p className="font-semibold">Your report was not sent. {failure.message}</p>;
  return (
    <>
      <p className="font-semibold">{failure.message}</p>
      <p>Your report may not have arrived. You can send it again: the same report counts only once.</p>
    </>
  );
}

function problemsOf(answers: Answers): Partial<Record<keyof Answers, string>> {
  const problems = {
    category: answers.category ? null : "Choose what the report is about.",
    place: answers.place ? null : "Choose a place.",
    day: answers.day ? null : "Choose the day.",
    timeBand: answers.timeBand ? null : "Choose the part of the day.",
    description: tooLong(answers.description, MAX_DESCRIPTION),
    supportingText: tooLong(answers.supportingText, MAX_SUPPORTING_TEXT),
  };
  return Object.fromEntries(Object.entries(problems).filter(([, problem]) => problem));
}

/** Said instead of `maxLength`, which cuts off a text that she pastes without telling her. */
function tooLong(text: string, limit: number): string | null {
  const { length } = [...text.trim()]; // counted as the server does
  const inWords = (count: number) => count.toLocaleString("en-GB");
  return length > limit ? `This text has ${inWords(length)} characters. Shorten it to ${inWords(limit)} or fewer.` : null;
}

function bodyOf({ category, place, day, timeBand, description, supportingText, extraNotes }: Answers): NewReport {
  return {
    category: category!,
    point: place!.cell,
    happened_on: day,
    time_band: timeBand!,
    description: description.trim() || null,
    supporting_text: supportingText.trim() || null,
    extra_notes: extraNotes,
  };
}

/** The first and the last day for the calendar, as `YYYY-MM-DD`. The server decides, so a wrong clock blocks nothing. */
function lastTwelveMonths(): { min: string; max: string } {
  const max = new Date(Date.now() + 5 * 60 * 60 * 1000).toISOString().slice(0, 10); // Pakistan is UTC+5 all year
  return { min: `${Number(max.slice(0, 4)) - 1}${max.slice(4)}`, max };
}

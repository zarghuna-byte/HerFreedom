import type { ReactNode, Ref } from "react";

import { isRough } from "../../components/maps/LocationMessage";
import type { RouteId } from "../../components/maps/route-lines";
import { distance } from "../../services/area";
import { Lines, OptionCard } from "./OptionCard";
import { RankingTable, Sources } from "./Ranking";
import { type Answer, type End, END_LABELS, ENDS, type Preference, PREFERENCES, type Question, type Stop } from "./trip";

type ResultsProps = {
  answer: Answer;
  question: Question;
  stops: Record<End, Stop>;
  selectedId: RouteId;
  selectedStreet: number | null;
  onShow: (id: RouteId) => void;
  onStreet: (id: RouteId, street: number) => void;
  headingRef: Ref<HTMLHeadingElement>;
  /** What she can do next with this trip. */
  children: ReactNode;
};

/** The routes in words. Everything that the map shows is also here. */
export function Results({
  answer: { options: found, unavailable_preferences, disclaimer, ranking, sources },
  question,
  stops,
  selectedId,
  selectedStreet,
  onShow,
  onStreet,
  headingRef,
  children,
}: ResultsProps) {
  // The API explains what "Recommended" means. This page never says that word: the card says what the route matches.
  const options = found.map((option) => ({
    ...option,
    limitations: option.limitations.filter((line) => !line.includes("Recommended")),
  }));
  const others = options.length - 1;
  // Written once, so that what is different stands out on the cards.
  const shared = !others
    ? []
    : options[0]!.limitations.filter((line) => options.every(({ limitations }) => limitations.includes(line)));
  // The ranking already says which weight could not count.
  const unavailable = ranking ? [] : unavailable_preferences;

  return (
    <section aria-labelledby="routes-heading" >
      <h2 id="routes-heading" ref={headingRef} tabIndex={-1} className="scroll-mt-6 text-xl">
        Routes
      </h2>
      {ranking && (
        <div className="mt-3 rounded-card border-2 border-plum bg-white p-4">
          <p className="font-semibold">Why this order</p>
          <p className="mt-1">{ranking.summary}</p>
        </div>
      )}
      <div
        className="mt-3 rounded-control bg-amber-soft px-4 py-3 text-amber"
      >
        <p className="font-semibold">{disclaimer}</p>
        {shared.length > 0 && (
          <details className="mt-1 text-sm">
            <summary className="min-h-8 cursor-pointer content-center font-semibold">What is not known for these routes</summary>
            <Lines lines={shared} />
          </details>
        )}
      </div>
      {ENDS.map((end) => {
        const { accuracy = null } = stops[end];
        return (
          isRough(accuracy) && (
            <p key={end} className="mt-3 rounded-control bg-amber-soft px-4 py-3 text-amber">
              SheRoute knows your {END_LABELS[end].toLowerCase()} only to about {distance(accuracy!)}. These routes can{" "}
              {end === "origin" ? "begin" : "end"} that far from the real place.
            </p>
          )
        );
      })}
      {unavailable.map(({ preference, reason }) => (
        <p key={preference} className="mt-3 rounded-control bg-blush px-4 py-3">
          “{PREFERENCES[preference as Preference]?.label ?? preference}” is not available for this trip. {reason}
        </p>
      ))}
      <ul className="mt-4 space-y-4">
        {options.map((option) => (
          <li key={option.id}>
            <OptionCard
              option={option}
              ranked={ranking?.options.find(({ id }) => id === option.id)}
              question={question}
              others={others}
              limitations={option.limitations.filter((line) => !shared.includes(line))}
              selected={option.id === selectedId}
              street={option.id === selectedId ? selectedStreet : null}
              onShow={() => onShow(option.id)}
              onStreet={(street) => onStreet(option.id, street)}
            />
          </li>
        ))}
      </ul>
      <div className="mt-4 space-y-3">
        {ranking && options.length > 1 && <RankingTable ranking={ranking} />}
        <Sources sources={sources} />
      </div>
      {children}
    </section>
  );
}

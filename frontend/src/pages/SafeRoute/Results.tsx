import type { ReactNode, Ref } from "react";

import type { RouteId } from "../../components/maps/route-lines";
import { Lines, OptionCard } from "./OptionCard";
import { type Answer, type Preference, PREFERENCES, type Question } from "./trip";

type ResultsProps = {
  answer: Answer;
  question: Question;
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
  answer: { options, unavailable_preferences, disclaimer },
  question,
  selectedId,
  selectedStreet,
  onShow,
  onStreet,
  headingRef,
  children,
}: ResultsProps) {
  const isOnly = options.length === 1;
  // Written once, so that what is different stands out on the cards.
  const shared = isOnly
    ? []
    : options[0]!.limitations.filter((line) => options.every(({ limitations }) => limitations.includes(line)));
  // The form always says that this one is not available.
  const unavailable = unavailable_preferences.filter(({ preference }) => preference !== "lower_exposure");

  return (
    <section aria-labelledby="routes-heading" className="order-last lg:order-none lg:col-start-1">
      <h2 id="routes-heading" ref={headingRef} tabIndex={-1} className="scroll-mt-6 text-xl">
        Routes
      </h2>
      <div className="mt-3 rounded-control bg-amber-soft px-4 py-3 text-amber">
        <p className="font-semibold">{disclaimer}</p>
        {shared.length > 0 && (
          <div className="mt-2 text-sm">
            <p className="mb-1 font-semibold">For each of these routes:</p>
            <Lines lines={shared} />
          </div>
        )}
      </div>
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
              question={question}
              isOnly={isOnly}
              limitations={option.limitations.filter((line) => !shared.includes(line))}
              selected={option.id === selectedId}
              street={option.id === selectedId ? selectedStreet : null}
              onShow={() => onShow(option.id)}
              onStreet={(street) => onStreet(option.id, street)}
            />
          </li>
        ))}
      </ul>
      {children}
    </section>
  );
}

import { useState } from "react";

import { Button } from "../../components/common/Button";
import { Field } from "../../components/common/Field";
import { CATEGORIES, keysOf, monthInWords, TIME_BANDS } from "../../services/reports";
import { type Filters, lastMonths, NO_FILTERS } from "./filters";

const MONTHS = 24; // older reports are there with "Any month"

export function ReportFilters({ filters, onChange }: { filters: Filters; onChange: (filters: Filters) => void }) {
  const [months] = useState(() => lastMonths(MONTHS));
  const { from, to } = filters;
  const set = (change: Partial<Filters>) => onChange({ ...filters, ...change });

  return (
    <section aria-labelledby="filters-heading">
      <h2 id="filters-heading" className="text-xl">
        Filter the reports
      </h2>
      <p className="mt-1 text-sm">
        This changes the reports and their groups, and nothing else. A report has a month and not a day.
      </p>
      <div className="mt-3 grid gap-x-4 gap-y-3 sm:grid-cols-2">
        <Field
          as="select"
          label="Type of report"
          value={filters.category}
          onChange={(event) => set({ category: event.target.value as Filters["category"] })}
        >
          <option value="">Any type</option>
          {keysOf(CATEGORIES).map((category) => (
            <option key={category} value={category}>
              {CATEGORIES[category].label}
            </option>
          ))}
        </Field>
        <Field
          as="select"
          label="Time of day"
          value={filters.timeBand}
          onChange={(event) => set({ timeBand: event.target.value as Filters["timeBand"] })}
        >
          <option value="">Any time</option>
          {keysOf(TIME_BANDS).map((band) => (
            <option key={band} value={band}>
              {TIME_BANDS[band].label}, {TIME_BANDS[band].hours}
            </option>
          ))}
        </Field>
        {/* A month that would end before it starts cannot be chosen, so there is never such a question. */}
        <Field as="select" label="From" value={from} onChange={(event) => set({ from: event.target.value })}>
          <MonthOptions months={months} isImpossible={(month) => to !== "" && month > to} />
        </Field>
        <Field as="select" label="To" value={to} onChange={(event) => set({ to: event.target.value })}>
          <MonthOptions months={months} isImpossible={(month) => month < from} />
        </Field>
      </div>
      <Button variant="secondary" className="mt-4" onClick={() => onChange(NO_FILTERS)}>
        Clear the filters
      </Button>
    </section>
  );
}

function MonthOptions({ months, isImpossible }: { months: string[]; isImpossible: (month: string) => boolean }) {
  return (
    <>
      <option value="">Any month</option>
      {months.map((month) => (
        <option key={month} value={month} disabled={isImpossible(month)}>
          {monthInWords(month)}
        </option>
      ))}
    </>
  );
}

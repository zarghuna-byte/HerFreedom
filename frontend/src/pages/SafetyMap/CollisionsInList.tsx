import type { UseQueryResult } from "@tanstack/react-query";

import { EvidenceDetails } from "../../components/common/EvidenceBadge";
import { Field } from "../../components/common/Field";
import { type CollisionFilters, SEVERITIES, SEVERITY_WORDS } from "../../components/maps/collisions";
import type { ApiError } from "../../services/api";
import type { components } from "../../services/api-types";
import { Layer, Loaded } from "./LayerList";

type CollisionsInListProps = {
  query: UseQueryResult<components["schemas"]["MapCollisions"], ApiError>;
  shown: boolean;
  onChange: (shown: boolean) => void;
  filters: CollisionFilters;
  onFilter: (filters: CollisionFilters) => void;
  /** How many pass the filters. */
  count: number;
};

const number = new Intl.NumberFormat("en-GB");

/** Past road collisions, always apart from what people report. */
export function CollisionsInList({ query, shown, onChange, filters, onFilter, count }: CollisionsInListProps) {
  return (
    <Layer name="Past road collisions" toggle={{ label: "Show past road collisions", shown, onChange }}>
      <Loaded query={query} what="past road collisions">
        {({ years, note, evidence }) => (
          <>
            <p>{note}</p>
            <Field
              as="select"
              label="Year"
              value={filters.year ?? ""}
              onChange={({ target }) => onFilter({ ...filters, year: target.value ? Number(target.value) : null })}
            >
              <option value="">
                {years[0]} to {years.at(-1)}
              </option>
              {years.map((year) => (
                <option key={year}>{year}</option>
              ))}
            </Field>
            <fieldset>
              <legend className="font-semibold">Severity, as the police recorded it</legend>
              <div className="flex flex-wrap gap-x-5">
                {SEVERITIES.map((severity) => (
                  <Field
                    key={severity}
                    type="checkbox"
                    label={SEVERITY_WORDS[severity]}
                    checked={filters.severities.includes(severity)}
                    onChange={({ target }) =>
                      onFilter({
                        ...filters,
                        severities: SEVERITIES.filter((one) =>
                          one === severity ? target.checked : filters.severities.includes(one),
                        ),
                      })
                    }
                  />
                ))}
              </div>
            </fieldset>
            <p role="status">{number.format(count)} collisions match and are on the map.</p>
            <EvidenceDetails evidence={evidence} />
          </>
        )}
      </Loaded>
    </Layer>
  );
}

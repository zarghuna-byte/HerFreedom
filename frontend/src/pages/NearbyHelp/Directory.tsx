import { useState } from "react";

import { ErrorState } from "../../components/common/ErrorState";
import { Skeleton } from "../../components/common/Skeleton";
import {
  SUPPORT_CATEGORIES,
  SUPPORT_CATEGORY_KEYS,
  type SupportCategory,
  useSupportDirectory,
} from "../../components/support/directory";
import { SupportCard } from "../../components/support/SupportCard";

/** The services that were checked by hand. They come before the places of the map, which nobody has checked. */
export function Directory() {
  const { data, error, refetch } = useSupportDirectory();
  const [category, setCategory] = useState<SupportCategory | null>(null);
  const [onlyWomen, setOnlyWomen] = useState(false);
  const services = (data?.services ?? []).filter(
    (one) => (!category || one.category === category) && (!onlyWomen || one.womens_specialist),
  );
  return (
    <section aria-labelledby="directory-heading" className="@container">
      <h2 id="directory-heading" className="text-2xl">
        Support services
      </h2>
      {data ? (
        <>
          <p className="mt-1 max-w-prose">{data.note}</p>
          <div role="group" aria-label="Which services" className="mt-4 flex flex-wrap gap-2">
            <Chip name="All" on={!category} onPress={() => setCategory(null)} />
            {SUPPORT_CATEGORY_KEYS.map((key) => (
              <Chip
                key={key}
                name={SUPPORT_CATEGORIES[key]}
                on={category === key}
                onPress={() => setCategory(category === key ? null : key)}
              />
            ))}
            <Chip name="Only services for women" on={onlyWomen} onPress={() => setOnlyWomen(!onlyWomen)} />
          </div>
          <p role="status" className="mt-3 font-semibold">
            {services.length === 1 ? "1 service" : `${services.length} services`}
          </p>
          <ul className="mt-3 grid gap-4 *:min-w-0 @2xl:grid-cols-2 @5xl:grid-cols-3">
            {services.map((service) => (
              <li key={service.id}>
                <SupportCard service={service} />
              </li>
            ))}
          </ul>
        </>
      ) : error ? (
        <ErrorState title="The support services did not load" message={error.message} onRetry={() => void refetch()} />
      ) : (
        <Skeleton label="Loading the support services" lines={6} />
      )}
    </section>
  );
}

function Chip({ name, on, onPress }: { name: string; on: boolean; onPress: () => void }) {
  return (
    <button
      type="button"
      aria-pressed={on}
      onClick={onPress}
      className="min-h-11 cursor-pointer rounded-full border border-rose bg-white px-4 text-sm font-semibold text-plum hover:bg-blush aria-pressed:border-plum aria-pressed:bg-plum aria-pressed:text-white"
    >
      {name}
    </button>
  );
}

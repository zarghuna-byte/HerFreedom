import { Link } from "react-router";

import { buttonClass } from "../../components/common/Button";
import { ErrorState } from "../../components/common/ErrorState";
import { Skeleton } from "../../components/common/Skeleton";
import { useSupportDirectory } from "../../components/support/directory";

/** Open day and night, so that they help whenever she looks. Nearby Help has all of them. */
const SHOWN = ["hazlehurst-sarc", "ldvs", "rape-crisis-247"];

export function SupportSection() {
  const { data, error, refetch } = useSupportDirectory();
  const services = SHOWN.flatMap((id) => data?.services.find((service) => service.id === id) ?? []);
  return (
    <section aria-labelledby="support-heading">
      <h2 id="support-heading" className="text-2xl">
        Support, day and night
      </h2>
      {data ? (
        <ul className="mt-4 grid gap-3 *:min-w-0 @2xl:grid-cols-3">
          {services.map(({ id, name, phone, serves }) => (
            <li key={id} className="rounded-card border border-rose bg-white p-4 shadow-card">
              <h3 className="text-base">{name}</h3>
              <a
                href={`tel:${phone!.replace(/[^\d+]/g, "")}`}
                className="mt-1 inline-flex min-h-11 items-center text-lg font-semibold underline decoration-berry decoration-2 underline-offset-4"
              >
                <span className="sr-only">Call {name}, </span>
                {phone}
              </a>
              <p className="text-sm">{serves}.</p>
            </li>
          ))}
        </ul>
      ) : error ? (
        <ErrorState title="The support services did not load" message={error.message} onRetry={() => void refetch()} />
      ) : (
        <Skeleton label="Loading support services" lines={3} />
      )}
      <Link to="/app/help" className={`${buttonClass("secondary")} mt-4`}>
        See all support and places near you
      </Link>
    </section>
  );
}

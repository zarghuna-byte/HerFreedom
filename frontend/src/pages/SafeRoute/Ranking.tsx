import type { Answer, Option, Ranked } from "./trip";

type RankingData = NonNullable<Answer["ranking"]>;

/** Why the routes are in this order, with every number that decided it. */
export function RankingTable({ ranking }: { ranking: RankingData }) {
  const first = ranking.options[0]!;
  return (
    <details className="rounded-card border border-rose bg-white p-4">
      <summary className="cursor-pointer font-semibold">How this order was made</summary>
      <p className="mt-2 text-sm">{ranking.method}</p>
      <div className="mt-3 overflow-x-auto" tabIndex={0} role="group" aria-label="Points of each route">
        <table className="w-full min-w-md text-left text-sm">
          <caption className="sr-only">The gap to the route that leads and the points, for each thing that you weighed</caption>
          <thead>
            <tr className="border-b border-rose">
              <th scope="col" className="py-2 pr-3">
                What
              </th>
              {ranking.options.map(({ id }) => (
                <th key={id} scope="col" className="py-2 pr-3">
                  Option {id}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {first.factors.map((factor, row) => (
              <tr key={factor.key} className="border-b border-blush align-top">
                <th scope="row" className="py-2 pr-3 font-semibold">
                  {factor.label}
                  <span className="block font-normal">{factor.counts ? `Weight ${factor.weight}` : "Does not count"}</span>
                </th>
                {ranking.options.map(({ id, factors }) => {
                  const mine = factors[row]!;
                  return (
                    <td key={id} className="py-2 pr-3">
                      {mine.value}
                      {factor.counts && (
                        <span className="block">
                          Gap {mine.gap.toFixed(2)}, {mine.points.toFixed(2)} points
                        </span>
                      )}
                    </td>
                  );
                })}
              </tr>
            ))}
            <tr>
              <th scope="row" className="py-2 pr-3">
                All points
              </th>
              {ranking.options.map(({ id, points }) => (
                <td key={id} className="py-2 pr-3 font-semibold">
                  {points.toFixed(2)}
                </td>
              ))}
            </tr>
          </tbody>
        </table>
      </div>
      {first.factors.map(({ key, label, note, weight }) =>
        note && weight > 0 ? (
          <p key={key} className="mt-2 text-sm">
            <strong>{label}:</strong> {note}
          </p>
        ) : null,
      )}
    </details>
  );
}

/** Where the comparison comes from and how new it is. */
export function Sources({ sources }: Pick<Answer, "sources">) {
  if (!sources.length) return null;
  return (
    <details className="rounded-card border border-rose bg-white p-4">
      <summary className="cursor-pointer font-semibold">Data behind this comparison</summary>
      <ul className="mt-2 space-y-3 text-sm">
        {sources.map(({ name, used_for, as_of, period, coverage }) => (
          <li key={name}>
            <p className="font-semibold">
              {name}
              {(as_of ?? period) && <span className="font-normal">, {as_of ? `as of ${day(as_of)}` : period}</span>}
            </p>
            <p>
              {used_for}. {coverage}
            </p>
          </li>
        ))}
      </ul>
    </details>
  );
}

const day = (date: string) =>
  new Intl.DateTimeFormat("en-GB", { dateStyle: "long", timeZone: "UTC" }).format(new Date(date));

/** The numbers that women compare first, in the same place on each card. */
export function KeyFacts({ option, ranked }: { option: Option; ranked: Ranked | undefined }) {
  const { collisions } = option;
  const infrastructure = ranked?.factors.find(({ key }) => key === "infrastructure");
  return (
    <dl className="mt-3 grid grid-cols-2 gap-2 text-sm">
      <Fact label="Past road collisions">
        {collisions ? (
          <>
            <strong>{collisions.total}</strong> within 50 m, {collisions.fatal + collisions.serious} fatal or serious
          </>
        ) : (
          "Not available"
        )}
      </Fact>
      <Fact label="Mapped infrastructure">{infrastructure?.value ?? "Not available"}</Fact>
    </dl>
  );
}

function Fact({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="rounded-control bg-pearl p-3">
      <dt className="font-semibold">{label}</dt>
      <dd>{children}</dd>
    </div>
  );
}

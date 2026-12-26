import type { ReactNode } from "react";

import { BarList } from "../../components/charts/BarList";
import { ChartFigure } from "../../components/charts/ChartFigure";
import { ColumnChart } from "../../components/charts/ColumnChart";
import { DataTable } from "../../components/charts/DataTable";
import { percent } from "../../components/charts/format";
import { Card } from "../../components/common/Card";
import { EvidenceDetails } from "../../components/common/EvidenceBadge";
import { Section } from "./Section";
import { type MlResults, period } from "./study";

const SHOWN = 6;

export function Quality({
  dataset,
  data_quality,
  classifier,
  generated_on,
}: Pick<MlResults, "dataset" | "data_quality" | "classifier" | "generated_on">) {
  const { notes, serious_share_per_year: serious, injury_based_share_per_year: injuryBased } = data_quality;
  // Said beside the numbers that need it, and not a second time in the list.
  const aboutSeverity = notes.filter((note) => note.includes("severity"));
  const about = `${dataset.area}, ${period(dataset.years)}`;
  const details = missingDetails(data_quality, classifier.features);
  const shown = details
    .flatMap(({ label, share }) => (share === undefined ? [] : { label, value: share }))
    .slice(0, SHOWN);
  const years = dataset.years.map(String);

  return (
    <Section id="quality">
      <div className="grid items-start gap-5 *:min-w-0 lg:grid-cols-2">
        <Card className="space-y-4">
          <h3 className="text-lg">Where the records come from</h3>
          <div className="@container">
            <EvidenceDetails evidence={dataset.evidence} period={period(dataset.years)} />
          </div>
          <p>
            Files: <OutsideLink href={dataset.url}>{dataset.name}</OutsideLink>, {dataset.publisher}
          </p>
          <p>
            Licence: <OutsideLink href={dataset.licence_url}>{dataset.licence}</OutsideLink>. {dataset.attribution}
          </p>
          <p>The results on this page were made on {longDate(generated_on)}.</p>
        </Card>
        <Card>
          <h3 className="text-lg">What was left out or is blank</h3>
          <ul className="mt-3 list-disc space-y-2 pl-5 marker:text-berry-strong">
            {notes
              .filter((note) => !aboutSeverity.includes(note))
              .map((note) => (
                <li key={note}>{note}</li>
              ))}
          </ul>
        </Card>
        <Card className="space-y-5 lg:col-span-2">
          {aboutSeverity.map((note) => (
            <p key={note} className="rounded-control bg-amber-soft px-[min(1rem,4vw)] py-3 text-amber">
              {note}
            </p>
          ))}
          <div className="grid gap-x-10 gap-y-6 *:min-w-0 lg:grid-cols-2">
            <ChartFigure
              title="Severity that follows from the injuries"
              about={`Share of the collisions recorded in this way, ${about}`}
              table={{
                columns: ["Year", "Share"],
                rows: Object.entries(injuryBased).map(([year, share]) => [year, percent(share)]),
              }}
            >
              <ColumnChart
                items={Object.entries(injuryBased).map(([year, share]) => ({ label: year, short: year, value: share }))}
                format={percent}
              />
            </ChartFigure>
            <DataTable
              caption={`Share of collisions recorded as serious, by the way the severity was recorded, ${about}`}
              columns={["Year", "All collisions", "It follows from the injuries", "The police chose it"]}
              rows={years.map((year) => [
                year,
                shareOr(serious.all?.[year]),
                shareOr(serious.injury_based?.[year]),
                shareOr(serious.other?.[year]),
              ])}
            />
          </div>
        </Card>
        <Card className="lg:col-span-2">
          <ChartFigure
            title="Details without a value"
            about={`Share of the records where the detail is blank, ${about}`}
            text={`The ${shown.length} details that are blank most often. The table has all ${details.length}.`}
            table={{
              columns: ["Detail", "All years", ...years],
              rows: details.map(({ label, share, perYear }) => [
                label,
                shareOr(share),
                ...years.map((year) => shareOr(perYear?.[year])),
              ]),
            }}
          >
            <BarList items={shown} format={percent} />
          </ChartFigure>
        </Card>
      </div>
    </Section>
  );
}

/** The largest share first, and what is not known last. The study keeps the hour as two numbers, and both are blank in the same records. */
function missingDetails(
  { missing_share, missing_share_per_year }: MlResults["data_quality"],
  features: MlResults["classifier"]["features"],
) {
  return features
    .map(({ key, label }) => {
      const column = key in missing_share ? key : `${key}_sin`;
      return { label, share: missing_share[column], perYear: missing_share_per_year[column] };
    })
    .sort((a, b) => (b.share ?? -1) - (a.share ?? -1));
}

const shareOr = (share: number | undefined) => (share === undefined ? "Not known" : percent(share));

function OutsideLink({ href, children }: { href: string; children: ReactNode }) {
  return (
    <a
      href={href}
      target="_blank"
      rel="noreferrer"
      className="font-semibold underline decoration-berry underline-offset-4"
    >
      {children}
      <span className="sr-only"> (opens in a new tab)</span>
    </a>
  );
}

/** A date without a time is read as UTC, so it is also written as UTC. */
const longDate = (isoDate: string) =>
  new Intl.DateTimeFormat("en-GB", { dateStyle: "long", timeZone: "UTC" }).format(new Date(isoDate));

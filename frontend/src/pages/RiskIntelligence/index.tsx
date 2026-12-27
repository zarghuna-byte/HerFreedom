import { useQuery } from "@tanstack/react-query";
import { useEffect, useRef } from "react";
import { Link, useLocation } from "react-router";

import { Card } from "../../components/common/Card";
import { ErrorState } from "../../components/common/ErrorState";
import { Skeleton } from "../../components/common/Skeleton";
import { api, type ApiError } from "../../services/api";
import { Answers } from "./Answers";
import { Leeds } from "./Leeds";
import { Quality } from "./Quality";
import { Records } from "./Records";
import { Relied } from "./Relied";
import { Scores } from "./Scores";
import { firstSentence, focusSection, LIST_ID, LongText, Section, type SectionId, SECTIONS } from "./Section";
import type { MlResults } from "./study";
import { StudyBanner } from "./StudyBanner";
import { Unusual } from "./Unusual";

export default function RiskIntelligence() {
  const { pathname } = useLocation();
  const view = pathname === "/app/collisions" ? "collisions" : pathname === "/app/uk-map" ? "map" : "ml";
  const { data, error, refetch } = useQuery<MlResults, ApiError>({
    queryKey: ["study"],
    queryFn: ({ signal }) => api.get("/api/models/metrics", { signal, isLarge: true }),
    staleTime: Infinity, // the file changes only when somebody runs the study again
    meta: { public: true },
  });

  return (
    // wrap-anywhere: with very large text on a small phone, a long word breaks instead of being cut off.
    <div className="@container space-y-6 wrap-anywhere">
      <h1 className="text-3xl">{view === "collisions" ? "Collision Explorer" : view === "map" ? "UK Safety & Mobility Map" : "ML Intelligence"}</h1>
      <StudyBanner />
      {data ? (
        <Study study={data} view={view} />
      ) : error ? (
        <>
          <ErrorState message={error.message} onRetry={() => void refetch()} />
          {error.code === "results_missing" && <SetupHelp />}
        </>
      ) : (
        <Skeleton label="Loading the results of the study" lines={8} />
      )}
    </div>
  );
}

function Study({ study, view }: { study: MlResults; view: "ml" | "collisions" | "map" }) {
  const { hash } = useLocation();
  const opened = useRef(false);
  useEffect(() => {
    // The router looks for a section in the address before the results are here, so the page goes there itself once.
    if (opened.current) return;
    opened.current = true;
    if (hash) focusSection(hash.slice(1))?.scrollIntoView();
  }, [hash]);
  const summary = study.classifier.plain_summary;

  if (view === "map") {
    return <div className="space-y-8"><p className="max-w-prose">Leeds collision records and fitted historical clusters. ONS and DfT survey findings are aggregate and are not plotted as incident locations.</p><Leeds hotspots={study.hotspots} /></div>;
  }
  if (view === "collisions") {
    return <div className="space-y-10"><Records patterns={study.patterns} dataset={study.dataset} /><Leeds hotspots={study.hotspots} /></div>;
  }

  return (
    // Where a line has room for few words only, a word of ten letters or more gets a hyphen where it breaks.
    <div className="space-y-14 @max-[19rem]:hyphens-auto [hyphenate-limit-chars:10_4_4]">
      <Section id="limits">
        <Card>
          <p className="font-heading text-xl leading-snug font-semibold">{firstSentence(summary)}</p>
        </Card>
        {/* Between the first sentence and the others, because on a phone the whole text fills a screen. */}
        <nav aria-labelledby={LIST_ID}>
          <h3 id={LIST_ID} tabIndex={-1} className="text-lg outline-none">
            On this page
          </h3>
          <ul className="mt-2 flex flex-wrap gap-2">
            {(Object.keys(SECTIONS) as SectionId[])
              .filter((id) => id !== "limits")
              .map((id) => (
                <li key={id}>
                  <Link
                    to={`#${id}`}
                    onClick={() => focusSection(id)} // the router scrolls there
                    className="inline-flex min-h-11 items-center rounded-control border border-rose bg-white px-4 py-2 font-semibold hover:bg-blush"
                  >
                    {SECTIONS[id]}
                  </Link>
                </li>
              ))}
          </ul>
        </nav>
        <Card>
          <h3 className="mb-2 text-lg">More about these limits</h3>
          <LongText withoutFirst>{summary}</LongText>
        </Card>
      </Section>
      <Kinds classifier={study.classifier} />
      <Records patterns={study.patterns} dataset={study.dataset} />
      <Scores classifier={study.classifier} dataset={study.dataset} />
      <Answers classifier={study.classifier} dataset={study.dataset} />
      <Relied classifier={study.classifier} dataset={study.dataset} />
      <Leeds hotspots={study.hotspots} />
      <Unusual anomalies={study.anomalies} dataset={study.dataset} />
      <Quality {...study} />
    </div>
  );
}

const KINDS = [
  {
    name: "Pattern",
    meaning: "Something that the records have in common, such as the hour with the most collisions. It is about the past.",
  },
  {
    name: "Classification",
    meaning:
      "A method reads the details of a record and answers with one of a few names. Here the names are the severities. The record already has the right answer, so the answers can be checked.",
  },
  {
    name: "Prediction",
    meaning: "A statement about something that has not happened yet. This page has none.",
  },
];

function Kinds({ classifier: { models } }: Pick<MlResults, "classifier">) {
  return (
    <Section id="kinds">
      <dl className="grid gap-4 lg:grid-cols-3">
        {KINDS.map(({ name, meaning }) => (
          <Card key={name}>
            <dt className="font-heading text-lg font-semibold">{name}</dt>
            <dd className="mt-1">{meaning}</dd>
          </Card>
        ))}
      </dl>
      <div className="max-w-prose space-y-2">
        <h3 className="text-lg">Two methods that learn from records</h3>
        <p>
          <strong>{models.random_forest.label}</strong> asks many sets of yes-or-no questions about the details of a
          record and combines their answers.
        </p>
        <p>
          <strong>{models.logistic_regression.label}</strong> gives each detail a weight for each severity, adds the
          weights up, and answers with the severity that gets the most.
        </p>
      </div>
    </Section>
  );
}

/** For the person who runs SheRoute. The app only reads the results, it does not make them. */
function SetupHelp() {
  return (
    <Card as="section" aria-labelledby="setup-heading">
      <h2 id="setup-heading" className="text-xl">
        How to make the results
      </h2>
      <p className="mt-2">This is for the person who runs SheRoute. The results of the study are kept in a file.</p>
      <ol className="mt-3 list-decimal space-y-2 pl-6">
        <li>Open a terminal in the folder of SheRoute.</li>
        <li>
          Run <code className="rounded-badge bg-blush px-2 py-1 font-semibold">make ml</code>. It downloads the records
          that are missing (about 250 MB), and it can take a long time.
        </li>
        <li>Come back to this page and press “Try again”.</li>
      </ol>
    </Card>
  );
}

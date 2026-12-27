import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router";

import { Card } from "../../components/common/Card";
import { ErrorState } from "../../components/common/ErrorState";
import { Skeleton } from "../../components/common/Skeleton";
import { api, type ApiError } from "../../services/api";
import type { MlResults } from "../RiskIntelligence/study";

const number = new Intl.NumberFormat("en-GB");

/** A compact entry point to the UK research, kept explicitly separate from community reports. */
export function MLSnapshot() {
  const study = useQuery<MlResults, ApiError>({
    queryKey: ["study"],
    queryFn: ({ signal }) => api.get("/api/models/metrics", { signal, isLarge: true }),
    staleTime: Infinity,
    meta: { public: true },
  });
  return (
    <section aria-labelledby="ml-snapshot-heading" className="space-y-3">
      <div>
        <h2 id="ml-snapshot-heading" className="text-2xl">UK road-safety research</h2>
        <p className="mt-1 max-w-prose">A separate STATS19 study. These historical collision records do not measure harassment or personal safety.</p>
      </div>
      {study.data ? (
        <Card className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          <Metric label="Usable collisions" value={number.format(study.data.dataset.collisions)} />
          <Metric label="Years in the dataset" value={`${study.data.dataset.years[0]}–${study.data.dataset.years.at(-1)}`} />
          <Metric label="Random Forest macro-F1" value={study.data.classifier.models.random_forest.macro_f1.toFixed(3)} />
          <Metric label="Leeds K-Means groups" value={String(study.data.hotspots.groups.length)} />
          <p className="text-sm sm:col-span-2 xl:col-span-4">
            Isolation Forest marked {number.format(study.data.anomalies.flagged)} unusual records in the saved analysis. “Unusual” does not mean dangerous.
          </p>
          <Link to="/app/risk" className="font-semibold text-plum underline underline-offset-4 sm:col-span-2 xl:col-span-4">
            Explore model evaluation and the collision map
          </Link>
        </Card>
      ) : study.error ? (
        <ErrorState message={study.error.message} onRetry={() => void study.refetch()} />
      ) : (
        <Skeleton label="Loading UK road-safety study summary" lines={3} />
      )}
    </section>
  );
}

function Metric({ label, value }: { label: string; value: string }) {
  return <div><p className="text-sm text-ink-muted">{label}</p><p className="mt-1 font-heading text-2xl font-semibold">{value}</p></div>;
}

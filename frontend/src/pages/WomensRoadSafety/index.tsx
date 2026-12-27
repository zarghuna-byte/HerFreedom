import { useQuery } from "@tanstack/react-query";

import { Card } from "../../components/common/Card";
import { ErrorState } from "../../components/common/ErrorState";
import { Skeleton } from "../../components/common/Skeleton";
import { api, type ApiError } from "../../services/api";

type Summary = {
  source: string;
  years: number[];
  casualty_rows: number;
  classified_sex_rows: number;
  unclassified_sex_rows: number;
  duplicate_casualty_keys_removed: number;
  sex_counts: Record<string, number>;
  severity_counts: Record<string, number>;
  age_band_counts: Record<string, number>;
  year_counts: Record<string, number>;
  geographic_and_collision_context: {
    joined_casualty_rows: number;
    unmatched_casualty_rows: number;
    female_collision_count: number | null;
    female_casualties_by_district: Record<string, number>;
    circumstances_by_sex: Record<string, Record<string, number>>;
  };
  note: string;
};

const count = (n: number) => new Intl.NumberFormat("en-GB").format(n);

export default function WomensRoadSafety() {
  const query = useQuery<Summary, ApiError>({
    queryKey: ["study", "casualties"],
    queryFn: ({ signal }) => api.get("/api/models/casualties", { signal, isLarge: true }),
    staleTime: Infinity,
    meta: { public: true },
  });
  return (
    <div className="@container space-y-6 wrap-anywhere">
      <p className="font-semibold text-plum">UK · Great Britain · STATS19</p>
      <h1 className="text-3xl">Women’s Road Safety Explorer</h1>
      <p className="max-w-prose text-lg">Explore recorded female casualty patterns in police-recorded injury collisions. This is casualty-level road-safety evidence, not a measure of harassment, gender-based violence, or personal safety.</p>
      {query.data ? <Explorer data={query.data} /> : query.error ? <ErrorState message={query.error.message} onRetry={() => void query.refetch()} /> : <Skeleton label="Loading casualty data" lines={5} />}
    </div>
  );
}

function Explorer({ data }: { data: Summary }) {
  const sexRows = Object.entries(data.sex_counts).sort(([a], [b]) => a.localeCompare(b));
  const severityRows = Object.entries(data.severity_counts).sort(([a], [b]) => a.localeCompare(b));
  const ageRows = Object.entries(data.age_band_counts).sort(([a], [b]) => a.localeCompare(b));
  return (
    <>
      <Card>
        <h2 className="font-heading text-xl font-semibold">Casualty records</h2>
        <p className="mt-2">{data.years[0]}–{data.years.at(-1)} · {count(data.casualty_rows)} casualty rows · {count(data.unclassified_sex_rows)} with unknown or other sex codes excluded from comparisons.</p>
        <p className="mt-2">Duplicate casualty keys removed: {count(data.duplicate_casualty_keys_removed)}.</p>
      </Card>
      <Card>
        <h2 className="font-heading text-xl font-semibold">Collision context, joined carefully</h2>
        <p className="mt-2">The casualty table joins to the cleaned collision explorer on year and collision index, validated as many casualties to one collision. {count(data.geographic_and_collision_context.joined_casualty_rows)} classified-sex casualty rows matched; {count(data.geographic_and_collision_context.unmatched_casualty_rows)} did not match the coordinate-cleaned collision table.</p>
        <p className="mt-2">Matched collision records involving at least one female-category casualty: {data.geographic_and_collision_context.female_collision_count === null ? "not available" : count(data.geographic_and_collision_context.female_collision_count)} across Great Britain. Leeds: {count(data.geographic_and_collision_context.female_casualties_by_district["E08000035"] ?? 0)} female-category casualty rows.</p>
        <div className="mt-4 grid gap-4 sm:grid-cols-2">{Object.entries(data.geographic_and_collision_context.circumstances_by_sex).map(([field, values]) => <Table key={field} title={field === "collision_severity" ? "Linked collision severity" : field === "speed_limit" ? "Linked speed limit (mph)" : "Linked urban/rural category"} rows={Object.entries(values).map(([key, n]) => [key.replace("|", " · source code "), count(n)])} />)}</div>
      </Card>
      <div className="grid gap-4 lg:grid-cols-2">
        <Table title="Recorded sex categories" rows={sexRows.map(([name, n]) => [name, count(n)])} />
        <Table title="Severity by recorded sex" rows={severityRows.map(([key, n]) => [key.replace("|", " · "), count(n)])} />
        <Table title="Age band by recorded sex" rows={ageRows.map(([key, n]) => [key.replace("|", " · band "), count(n)])} />
        <Table title="Casualties by year and recorded sex" rows={Object.entries(data.year_counts).sort(([a], [b]) => a.localeCompare(b)).map(([key, n]) => [key.replace("|", " · "), count(n)])} />
      </div>
      <Card><p>{data.note}</p><p className="mt-3 text-sm">Source: {data.source}. STATS19’s “sex” field does not establish gender identity. Reporting and classification may be incomplete or biased. Counts are descriptive and are not exposure-adjusted. The casualty files join to collisions using collision index, but the summaries here do not expand casualties into collision counts.</p></Card>
    </>
  );
}

function Table({ title, rows }: { title: string; rows: string[][] }) {
  return <Card><h2 className="font-heading text-lg font-semibold">{title}</h2><div className="mt-3 max-h-72 overflow-auto"><table className="w-full text-left text-sm"><thead><tr><th scope="col">Category</th><th scope="col" className="text-right">Casualties</th></tr></thead><tbody>{rows.map(([name, value]) => <tr key={name} className="border-t border-rose/40"><th scope="row" className="py-2 font-normal">{name}</th><td className="py-2 text-right tabular-nums">{value}</td></tr>)}</tbody></table></div></Card>;
}

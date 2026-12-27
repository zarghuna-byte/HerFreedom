import { Link } from "react-router";
import { useQuery } from "@tanstack/react-query";

import { Card } from "../../components/common/Card";
import { ErrorState } from "../../components/common/ErrorState";
import { Skeleton } from "../../components/common/Skeleton";
import { api, type ApiError } from "../../services/api";
import type { MlResults } from "../RiskIntelligence/study";

export default function UkOverview() {
  const query = useQuery<MlResults, ApiError>({ queryKey: ["study"], queryFn: ({ signal }) => api.get("/api/models/metrics", { signal, isLarge: true }), staleTime: Infinity, meta: { public: true } });
  const harassment = useQuery<ResearchPayload, ApiError>({ queryKey: ["research", "/api/research/harassment"], queryFn: ({ signal }) => api.get("/api/research/harassment", { signal, isLarge: true }), staleTime: Infinity, meta: { public: true } });
  const transport = useQuery<ResearchPayload, ApiError>({ queryKey: ["research", "/api/research/transport-safety"], queryFn: ({ signal }) => api.get("/api/research/transport-safety", { signal, isLarge: true }), staleTime: Infinity, meta: { public: true } });
  const allHarassment = harassment.data?.tables["Table 1"]?.rows.find((row) => row[1] === "All people");
  const femaleHarassment = harassment.data?.tables["Table 1"]?.rows.find((row) => row[1] === "Female");
  const afterDarkWalk = transport.data?.tables["Table 2"]?.rows.find((row) => String(row[0] ?? "").trim().startsWith("Walking/ wheelchair"));
  const areas = [
    ["Women's Road Safety Explorer", "/app/women", "Casualty-level sex and age summaries."],
    ["Collision Explorer", "/app/collisions", "Filter historical collision records on the Leeds map."],
    ["ML Intelligence", "/app/risk", "Review measured model performance and limitations."],
    ["Leeds Hotspot Map", "/app/risk#leeds", "Explore historical K-Means groups."],
    ["Mobility Insights", "/app/insights", "Explore descriptive research findings."],
  ] as const;
  return <div className="@container space-y-6 wrap-anywhere"><p className="font-semibold text-plum">SheRoute · United Kingdom</p><h1 className="text-3xl">UK Mobility & Road Safety Overview</h1><p className="max-w-prose text-lg">An intelligent women's mobility and road-safety research platform using machine learning, historical collision data and geospatial analysis.</p><p className="max-w-prose">ONS and DfT figures below are survey estimates. STATS19 records police-reported injury collisions; it does not measure harassment, gender-based violence or perceived personal safety.</p><div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4"><Metric title="Any harassment · all respondents" value={number(allHarassment?.[4])} suffix="%" source={harassment.data?.period ?? "ONS · loading"} error={harassment.error?.message} /><Metric title="Any harassment · female respondents" value={number(femaleHarassment?.[4])} suffix="%" source={harassment.data?.geography ?? "ONS · loading"} error={harassment.error?.message} /><Metric title="Felt safe walking to a stop after dark · women" value={number(afterDarkWalk?.[2], 100)} suffix="%" source="DfT · 2025 survey" error={transport.error?.message} /><Metric title="STATS19 collision records" value={query.data?.dataset.collisions} source={query.data ? `${query.data.dataset.area} · ${query.data.dataset.years[0]}–${query.data.dataset.years.at(-1)}` : "Loading STATS19"} error={query.error?.message} /></div><p className="text-sm">ONS: Crime Survey for England and Wales, year ending March 2026. DfT: Great Britain personal safety survey, fieldwork in 2025. Survey estimates are not counts of incidents.</p>{query.data ? <><Card><h2 className="font-heading text-xl font-semibold">Collision research dataset</h2><p className="mt-2">{query.data.dataset.area} · {query.data.dataset.years[0]}–{query.data.dataset.years.at(-1)} · {new Intl.NumberFormat("en-GB").format(query.data.dataset.collisions)} collision records</p><p className="mt-1">Model evaluation generated {query.data.generated_on}. Leeds is the detailed hotspot study area.</p></Card><div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">{areas.map(([label, to, description]) => <Card key={to}><h2 className="font-heading text-lg font-semibold"><Link className="underline decoration-rose underline-offset-4" to={to}>{label}</Link></h2><p className="mt-2">{description}</p></Card>)}</div></> : query.error ? <ErrorState message={query.error.message} onRetry={() => void query.refetch()} /> : <Skeleton label="Loading UK collision research overview" lines={5} />}</div>;
}

type ResearchPayload = { geography: string; period: string; tables: Record<string, { rows: (string | number | null)[][] }> };
function number(value: string | number | null | undefined, scale = 1): number | null { return typeof value === "number" && Number.isFinite(value) ? value * scale : null; }
function Metric({ title, value, suffix = "", source, error }: { title: string; value: number | null | undefined; suffix?: string; source: string; error?: string }) {
  return <Card><h2 className="text-sm font-semibold text-plum">{title}</h2>{value === undefined || value === null ? <p className="mt-2 text-sm">{error ? `Unavailable: ${error}` : "Loading published figure…"}</p> : <p className="mt-2 font-heading text-3xl font-bold">{typeof value === "number" ? `${value.toFixed(1)}${suffix}` : value}</p>}<p className="mt-2 text-xs">{source}</p></Card>;
}

import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";

import { Card } from "../components/common/Card";
import { ErrorState } from "../components/common/ErrorState";
import { Skeleton } from "../components/common/Skeleton";
import { api, type ApiError } from "../services/api";

type Payload = { source: string; geography: string; period: string; unit: string; tables: Record<string, { title: string; rows: (string | number | null)[][] }> };

export function PublishedResearch({ endpoint, title, intro }: { endpoint: string; title: string; intro: string }) {
  const query = useQuery<Payload, ApiError>({ queryKey: ["research", endpoint], queryFn: ({ signal }) => api.get(endpoint, { signal, isLarge: true }), staleTime: Infinity, meta: { public: true } });
  const [selected, setSelected] = useState("");
  const [filter, setFilter] = useState("");
  const tables = query.data ? Object.entries(query.data.tables) : [];
  const visibleTables = selected ? tables.filter(([key]) => key === selected) : tables;
  const filtered = useMemo(() => visibleTables.map(([key, table]) => {
    const needle = filter.trim().toLocaleLowerCase("en-GB");
    const rows = table.rows.filter((row, index) => index === 0 || !needle || row.some((cell) => String(cell ?? "").toLocaleLowerCase("en-GB").includes(needle)));
    return [key, table, rows] as const;
  }), [filter, visibleTables]);
  return <div className="@container space-y-6 wrap-anywhere"><h1 className="text-3xl">{title}</h1><p className="max-w-prose text-lg">{intro}</p>{query.data ? <><Card><p className="font-semibold">{query.data.source}</p><p className="mt-1">{query.data.geography} · {query.data.period}</p><p className="mt-1 text-sm">Unit: {query.data.unit}. Published aggregate survey data; no individual incident coordinates are available.</p></Card><Card><h2 className="font-heading text-lg font-semibold">Explore published tables</h2><div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2"><label className="grid min-w-0 gap-1 text-sm font-semibold">Table<select className="min-h-11 w-full min-w-0 rounded-lg border border-plum/30 bg-white px-3 font-normal" value={selected} onChange={(event) => setSelected(event.target.value)}><option value="">All tables</option>{tables.map(([key, table]) => <option key={key} value={key}>{table.title}</option>)}</select></label><label className="grid min-w-0 gap-1 text-sm font-semibold">Find a category or published value<input className="min-h-11 w-full min-w-0 rounded-lg border border-plum/30 bg-white px-3 font-normal" value={filter} onChange={(event) => setFilter(event.target.value)} placeholder="For example: women, bus, 2026" /></label></div><p className="mt-2 text-sm" aria-live="polite">{filtered.reduce((n, [, , rows]) => n + rows.length - 1, 0)} matching published rows. Filtering only narrows the displayed source table.</p></Card>{filtered.map(([key, table, rows]) => <Card key={key}><h2 className="font-heading text-lg font-semibold">{table.title}</h2><div className="mt-3 max-h-[28rem] overflow-auto"><table className="w-full text-left text-sm"><tbody>{rows.map((row, i) => <tr key={`${key}-${i}`} className={i === 0 ? "sticky top-0 bg-white font-semibold" : "border-t border-rose/30"}>{row.map((cell, j) => <td key={j} className="min-w-24 px-2 py-2 align-top">{cell === null ? "" : String(cell)}</td>)}</tr>)}</tbody></table></div><p className="mt-2 text-sm">Suppressed source cells remain marked as published; they are not treated as zero.</p></Card>)}</> : query.error ? <ErrorState message={query.error.message} onRetry={() => void query.refetch()} /> : <Skeleton label="Loading published survey tables" lines={6} />}</div>;
}

export function HarassmentIntelligence() {
  return <PublishedResearch endpoint="/api/research/harassment" title="Harassment research" intro="Explore the ONS Crime Survey for England and Wales estimates of harassment prevalence, types and broad settings. These are weighted survey estimates, not individual incident reports or precise locations." />;
}

export function MobilityInsights() {
  return <PublishedResearch endpoint="/api/research/transport-safety" title="Transport research" intro="Explore DfT survey findings on perceived safety, unwanted behaviour and transport use. The supplementary tables report survey proportions, not police-recorded incident counts." />;
}

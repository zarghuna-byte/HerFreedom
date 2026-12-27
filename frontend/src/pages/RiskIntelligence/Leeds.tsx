import { useState } from "react";
import { useQuery } from "@tanstack/react-query";

import { DataTable } from "../../components/charts/DataTable";
import { count, percent } from "../../components/charts/format";
import { Card } from "../../components/common/Card";
import { ErrorState } from "../../components/common/ErrorState";
import { lazyMap } from "../../components/maps/MapSlot";
import { NearMapSlot } from "../../components/maps/NearMapSlot";
import { api, type ApiError } from "../../services/api";
import type { components } from "../../services/api-types";
import { Limits, LongText, Method, Section } from "./Section";
import { type MlResults, period } from "./study";

const LeedsMap = lazyMap(() => import("./LeedsMap"));

/**
 * With large text on a small phone, the map goes to the edges of the screen, or it would cut off some circles. For them
 * it can also be higher than the free part of a small screen.
 */
const MAP_SIZE = "h-96 max-lg:max-h-none @max-[19rem]:-mx-4 lg:h-[34rem] lg:max-h-[80vh]";

/** Our choice, because the file has no centre: a well-known building in the middle of the city. */
const CITY_CENTRE = { name: "Leeds Town Hall", latitude: 53.8003, longitude: -1.5497 };
type Explorer = components["schemas"]["CollisionExplorer"];

export function Leeds({ hotspots }: Pick<MlResults, "hotspots">) {
  const { area, years, collisions, choice, stability, groups, radius_note, severity_note } = hotspots;
  const [year, setYear] = useState<number | "all">("all");
  const [cluster, setCluster] = useState<number | "all">("all");
  const [severity, setSeverity] = useState<number | "all">("all");
  const [anomaliesOnly, setAnomaliesOnly] = useState(false);
  const exploreYears = [...new Set([...years, hotspots.nearby_check.year])].sort();
  const params = new URLSearchParams({ area: "leeds", limit: "1500" });
  if (year !== "all") params.set("year", String(year));
  if (cluster !== "all") params.set("cluster", String(cluster));
  if (severity !== "all") params.set("severity", String(severity));
  if (anomaliesOnly) params.set("anomalies_only", "true");
  const explorer = useQuery<Explorer, ApiError>({
    queryKey: ["study", "explore", year, cluster, severity, anomaliesOnly],
    queryFn: ({ signal }) => api.get(`/api/models/explore?${params}`, { signal, isLarge: true }),
    staleTime: Infinity,
    meta: { public: true },
  });
  return (
    <Section id="leeds" kind="Pattern">
      <LongText>{hotspots.plain_summary}</LongText>
      <div className="@container">
        <h3 id="map-of-groups" className="text-lg">
          Map of the groups in Leeds
        </h3>
        <p className="mt-1 mb-3 max-w-prose">
          Each circle is a fitted K-Means group centre and reaches the radius in the list below. Dots are actual
          collision records for the selected filters. {radius_note}
        </p>
        <div className="mb-3 flex flex-wrap items-end gap-3">
          <label className="grid gap-1 font-semibold" htmlFor="hotspot-year">
            Year
            <select id="hotspot-year" value={year} onChange={(event) => setYear(event.target.value === "all" ? "all" : Number(event.target.value))} className="min-h-11 rounded-control border border-rose bg-white px-3 font-normal">
              <option value="all">All available years</option>
              {exploreYears.map((value) => <option key={value} value={value}>{value}</option>)}
            </select>
          </label>
          <label className="grid gap-1 font-semibold" htmlFor="hotspot-severity">
            Recorded severity
            <select id="hotspot-severity" value={severity} onChange={(event) => setSeverity(event.target.value === "all" ? "all" : Number(event.target.value))} className="min-h-11 rounded-control border border-rose bg-white px-3 font-normal">
              <option value="all">All severity categories</option><option value="1">Fatal</option><option value="2">Serious</option><option value="3">Slight</option>
            </select>
          </label>
          <label className="grid gap-1 font-semibold" htmlFor="hotspot-cluster">
            K-Means group
            <select id="hotspot-cluster" value={cluster} onChange={(event) => setCluster(event.target.value === "all" ? "all" : Number(event.target.value))} className="min-h-11 rounded-control border border-rose bg-white px-3 font-normal">
              <option value="all">All groups</option>
              {groups.map(({ number }) => <option key={number} value={number}>Group {number}</option>)}
            </select>
          </label>
          <label className="flex min-h-11 items-center gap-2 rounded-control border border-rose bg-white px-3">
            <input type="checkbox" checked={anomaliesOnly} onChange={(event) => setAnomaliesOnly(event.target.checked)} />
            Unusual records only
          </label>
        </div>
        {explorer.isError && <ErrorState message={explorer.error.message} onRetry={() => void explorer.refetch()} />}
        {explorer.data && (
          <p className="mb-2 text-sm" role="status">
            Showing {count(explorer.data.records.length)} of {count(explorer.data.total)} matching collision records.
            {explorer.data.total > explorer.data.records.length ? " The map is capped at 1,500 records for responsiveness." : ""}
          </p>
        )}
        <NearMapSlot labelledBy="map-of-groups" className={MAP_SIZE}>
          <LeedsMap groups={groups} records={explorer.data?.records} className={MAP_SIZE} />
        </NearMapSlot>
        {explorer.data && <p className="mt-2 max-w-prose text-sm">{explorer.data.note}</p>}
      </div>
      <Card className="space-y-4">
        <DataTable
          caption={`The same groups as a list. ${area}, ${period(years)}, ${count(collisions)} collisions`}
          columns={[
            "Group",
            "From the city centre",
            "Collisions",
            "Half are within",
            groups[0]?.severity[0]?.label ?? "Severity",
            "Centre (latitude, longitude)",
          ]}
          rows={groups.map(({ number, latitude, longitude, collisions, radius_m, severity: [severe] }) => [
            `Group\u00a0${number}`,
            fromCentre(latitude, longitude),
            count(collisions),
            km(radius_m),
            severe ? `${percent(severe.count / collisions)} (${count(severe.count)})` : "Not known",
            `${latitude.toFixed(3)}, ${longitude.toFixed(3)}`,
          ])}
        />
        <p className="max-w-prose text-sm">
          The city centre here is {CITY_CENTRE.name} ({CITY_CENTRE.latitude}, {CITY_CENTRE.longitude}). Distances are in
          a straight line to the centre of the group.
        </p>
        <p className="max-w-prose rounded-control bg-amber-soft px-[min(1rem,4vw)] py-3 text-amber">{severity_note}</p>
      </Card>
      <Limits title="Limits of these groups" items={hotspots.limitations} />
      <div className="space-y-2">
        <Method title="How the number of groups was chosen">{choice.plain}</Method>
        <Method title="Do the groups change with another start?">{stability.plain}</Method>
      </div>
    </Section>
  );
}

const km = (metres: number) => `${(metres / 1000).toFixed(1)} km`;

const DIRECTIONS = ["north", "north-east", "east", "south-east", "south", "south-west", "west", "north-west"];
/** In Leeds. The earth is not a perfect ball, so these are not the same in another place. */
const METRES_PER_DEGREE = { north: 111_300, east: 65_890 };

/** Such as "4.6 km north-east". A city is small enough to treat as flat. */
function fromCentre(latitude: number, longitude: number): string {
  const north = (latitude - CITY_CENTRE.latitude) * METRES_PER_DEGREE.north;
  const east = (longitude - CITY_CENTRE.longitude) * METRES_PER_DEGREE.east;
  const eighths = Math.round(Math.atan2(east, north) / (Math.PI / 4));
  return `${km(Math.hypot(north, east))} ${DIRECTIONS[(eighths + 8) % 8]}`;
}

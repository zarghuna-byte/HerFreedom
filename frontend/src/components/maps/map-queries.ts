import { queryOptions } from "@tanstack/react-query";

import { api, type ApiError } from "../../services/api";
import type { components } from "../../services/api-types";

/**
 * The public data of the maps. Two pages use the same answers, so a key and its mark stand here only once. `filter` is
 * a query with its question mark, or empty for all public reports.
 */

type Schemas = components["schemas"];

export const incidentsQuery = (filter = "") =>
  queryOptions<Schemas["Incidents"], ApiError>({
    queryKey: ["map-incidents", filter],
    queryFn: ({ signal }) => api.get(`/api/map/incidents${filter}`, { signal }),
    meta: { public: true },
  });

export const hotspotsQuery = (filter = "") =>
  queryOptions<Schemas["HotspotResult"], ApiError>({
    queryKey: ["map-hotspots", filter],
    queryFn: ({ signal }) => api.get(`/api/map/hotspots${filter}`, { signal }),
    meta: { public: true },
  });

export const facilitiesQuery = queryOptions<Schemas["MapFacilities"], ApiError>({
  queryKey: ["map-facilities"],
  queryFn: ({ signal }) => api.get("/api/map/facilities", { signal }),
  staleTime: Infinity, // the map data does not change while the page is open
  meta: { public: true },
});

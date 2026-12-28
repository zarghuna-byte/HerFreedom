import { useQuery } from "@tanstack/react-query";

import { api, type ApiError } from "../services/api";
import type { components } from "../services/api-types";

type AlertService = components["schemas"]["AlertService"];

/** Whether this server can really send an overdue email. Undefined until it has said so, and that never reads as yes. */
export function useAlertService(): AlertService | undefined {
  return useQuery<AlertService, ApiError>({
    queryKey: ["alert-service"],
    queryFn: ({ signal }) => api.get("/api/alert-service", { signal }),
    staleTime: Infinity,
    meta: { public: true },
  }).data;
}

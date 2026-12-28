import { useQuery } from "@tanstack/react-query";

import { api, type ApiError } from "../../services/api";
import type { components } from "../../services/api-types";

export type SupportDirectory = components["schemas"]["SupportDirectory"];
export type SupportService = components["schemas"]["SupportService"];
export type SupportCategory = SupportService["category"];

export const SUPPORT_CATEGORIES: Record<SupportCategory, string> = {
  sexual_violence: "Sexual violence",
  domestic_abuse: "Domestic abuse",
  womens_support: "Women's organisations",
  emergency_department: "Emergency departments",
  police: "Police",
  emotional_support: "Someone to talk to",
};
export const SUPPORT_CATEGORY_KEYS = Object.keys(SUPPORT_CATEGORIES) as SupportCategory[];

export const useSupportDirectory = () =>
  useQuery<SupportDirectory, ApiError>({
    queryKey: ["support-directory"],
    queryFn: ({ signal }) => api.get("/api/support-directory", { signal }),
    staleTime: Infinity,
    meta: { public: true },
  });

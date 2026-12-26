import type { components } from "../../services/api-types";
import type { Evidence, Indicator } from "../../services/shared-types";
import { ACCOUNT } from "../../test-utils";
import { REPORTS } from "../SafetyMap/fixtures";

/** Made-up answers of the API, for the tests of this page only. */

type Schemas = components["schemas"];
export type GuestSummary = Schemas["DashboardSummary"];
export type HerSummary = Schemas["MyDashboardSummary"];
export type OpenTrip = Schemas["OpenTrip"];
export type RecentRoute = Schemas["RecentRouteOut"];

const evidence = (note: string, values: Partial<Evidence> = {}): Evidence => ({
  source: "Test source",
  collected_on: null,
  coverage: null,
  level: "none",
  note,
  ...values,
});

const indicator = (key: string, label: string, plain: string, values: Partial<Indicator> = {}): Indicator => ({
  key,
  label,
  available: true,
  value: 1,
  unit: "places",
  plain,
  why: `The API says why ${key} is here.`,
  evidence: evidence(`The API explains ${key}.`),
  ...values,
});
const missing = (key: string, label: string, plain: string) =>
  indicator(key, label, plain, { available: false, value: null, unit: null });

export const NO_HOTSPOTS = missing("hotspots", "Hotspots on the map", "The API has too few reports to look.");
export const LOOKING = missing("hotspots", "Hotspots on the map", "The API is still looking for hotspots.");
const HOTSPOTS = indicator("hotspots", "Hotspots on the map", "The API found 2 hotspots.", {
  value: 2,
  unit: "hotspots",
});

const FOR_GUESTS = missing("route_options", "Route alternatives", "The API says that nobody is signed in.");
const HISTORY_OFF = missing("route_options", "Route alternatives", "The API says that route history is off.");
const NOTHING_SAVED = missing("route_options", "Route alternatives", "The API says that nothing is saved.");
const HER_OPTIONS = indicator("route_options", "Route alternatives", "Your 2 saved comparisons gave 5 route options.", {
  value: 5,
  unit: "options",
});

/** What everyone gets, with this many public reports. */
export function guestSummary(total: number, months: Schemas["MonthCount"][] = [], hotspots?: Indicator): GuestSummary {
  const enough = months.length > 0;
  return {
    indicators: [
      total === 0
        ? missing("reports", "Community reports", "The API has no reports. That does not mean lower risk.")
        : indicator("reports", "Community reports", `The API counts ${total} reports.`, {
            value: total,
            unit: "reports",
          }),
      hotspots ?? (enough ? HOTSPOTS : NO_HOTSPOTS),
      indicator("facilities", "Facilities on the map", "The API lists 232 facilities.", { value: 232 }),
      FOR_GUESTS,
      indicator("walkway_coverage", "Map data about walkways", "The API knows 14% of the walkways.", {
        value: 14,
        unit: "%",
        evidence: evidence("Volunteers make this map.", { coverage: 0.14953, level: "low" }),
      }),
      indicator("lighting_coverage", "Map data about street lighting", "The API knows less than 1% of the lighting.", {
        value: 0.023,
        unit: "%",
        evidence: evidence("Volunteers make this map.", { coverage: 0.00023, level: "low" }),
      }),
    ],
    recent_reports: total === 0 ? [] : REPORTS,
    trend: {
      available: enough,
      reason: enough ? "The API says that this month is not over." : "The API shows no months below 30 reports.",
      months,
      this_month: "2026-12",
      evidence: evidence("The API says what can make the months misleading."),
    },
  };
}

export const EMPTY = guestSummary(0);
export const FEW = guestSummary(3);
export const MONTHS = [
  { month: "2026-10", count: 24 },
  { month: "2026-11", count: 0 },
  { month: "2026-12", count: 12 },
];
export const MANY = guestSummary(36, MONTHS);

export const TRIP: OpenTrip = {
  id: "trip-1",
  destination_name: "Saddar",
  expected_arrival: "2026-12-25T13:30:00Z", // 18:30 in Peshawar
  status: "active",
  late: false,
};

export const ROUTES: RecentRoute[] = [
  {
    origin: { lat: 34.002, lon: 71.54 },
    destination: { lat: 34.0, lon: 71.49 },
    origin_name: "Saddar",
    destination_name: "یونیورسٹی ٹاؤن",
    mode: "walk",
    preference: "infrastructure",
    option_count: 3,
    compared_at: "2026-12-24T14:10:00Z",
  },
  {
    origin: { lat: 34.01, lon: 71.55 },
    destination: { lat: 34.004, lon: 71.504 },
    origin_name: null,
    destination_name: "City Hospital",
    mode: "drive",
    preference: "shortest",
    option_count: 1,
    compared_at: "2026-12-25T10:00:00Z",
  },
];

/** The same with what belongs to the signed-in user. */
export function herSummary(
  { account_id = ACCOUNT.id, current_trip = null, recent_routes = null }: Partial<HerSummary> = {},
  shared: GuestSummary = MANY,
): HerSummary {
  const options = recent_routes === null ? HISTORY_OFF : recent_routes.length === 0 ? NOTHING_SAVED : HER_OPTIONS;
  return {
    ...shared,
    indicators: shared.indicators.map((one) => (one.key === "route_options" ? options : one)),
    account_id,
    current_trip,
    recent_routes,
  };
}


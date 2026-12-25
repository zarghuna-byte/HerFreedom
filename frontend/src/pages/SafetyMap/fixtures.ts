import type { components } from "../../services/api-types";
import type { PublicReport } from "../../services/reports";
import type { Evidence, Indicator } from "../../services/shared-types";

/** Made-up answers of the API, for the tests of this page only. */

type Schemas = components["schemas"];

const evidence = (note: string, values: Partial<Evidence> = {}): Evidence => ({
  source: "Test source",
  collected_on: null,
  coverage: null,
  level: "none",
  note,
  ...values,
});

const WEST = { lat: 34.00125, lon: 71.50125 };
const EAST = { lat: 34.00625, lon: 71.50625 };

export const REPORTS: PublicReport[] = [
  { id: "r1", category: "poor_lighting", cell: WEST, month: "2026-11", time_band: "evening", verification: "verified" },
  { id: "r2", category: "other", cell: EAST, month: "2026-11", time_band: "morning", verification: "unverified" },
  { id: "r3", category: "broken_facility", cell: WEST, month: "2026-08", time_band: "night", verification: "unverified" },
];

export const incidents = (reports = REPORTS, plain = "The API counts the reports."): Schemas["Incidents"] => ({
  reports,
  plain,
  evidence: evidence("The API explains the reports."),
});

export const GROUPS: Schemas["Hotspot"][] = [
  {
    centre: WEST,
    radius_m: 400,
    count: 22,
    categories: { poor_lighting: 20, other: 2 },
    time_bands: { night: 22 },
    first_month: "2026-01",
    last_month: "2026-11",
  },
  {
    centre: EAST,
    radius_m: 300,
    count: 12,
    categories: { broken_facility: 12 },
    time_bands: { morning: 7, evening: 5 },
    first_month: "2026-10",
    last_month: "2026-10",
  },
];

export const hotspots = (clusters: Schemas["Hotspot"][] = []): Schemas["HotspotResult"] => ({
  available: clusters.length > 0,
  reason: clusters.length > 0 ? "The API found something." : "The API has too few reports to look.",
  clusters,
  evidence: evidence("The API explains the groups."),
});

const place = (id: string, values: Partial<Schemas["MapFacility"]>): Schemas["MapFacility"] => ({
  id,
  type: "hospital",
  name: null,
  name_en: null,
  name_ur: null,
  label: values.name ?? "Hospital (no name on the map)",
  lat: 34.0,
  lon: 71.5,
  ...values,
});

export const FACILITIES: Schemas["MapFacilities"] = {
  facilities: [
    place("node-1", { name: "City Hospital", lat: 34.004, lon: 71.504 }),
    place("node-2", { lat: 34.02 }),
    place("node-3", { type: "police", name: "Tehkal Police Station", lat: 34.01, lon: 71.51 }),
    place("node-4", { type: "transport", name: "Board Bazaar Stop", lat: 34.0, lon: 71.49 }),
  ],
  evidence: evidence("The API explains the places."),
};

type Status = Schemas["LayerProperties"]["lit"];

const street = (walkway: Status, lit: Status, ...lines: [number, number][][]): Schemas["LayerFeature"] => ({
  type: "Feature",
  properties: { walkway, lit },
  geometry: { type: "MultiLineString", coordinates: lines },
});

export const STREETS: Schemas["MapLayers"] = {
  type: "FeatureCollection",
  features: [
    street("yes", "unknown", [[71.5, 34.0], [71.51, 34.0]], [[71.5, 34.01], [71.51, 34.01]]),
    street("no", "unknown", [[71.5, 34.005], [71.51, 34.005]]),
    street("unknown", "yes", [[71.505, 34.0045], [71.506, 34.0045]]),
    street("no", "no", [[71.5, 34.015], [71.501, 34.015]]),
  ],
  evidence: {
    walkway: evidence("The API says how many walkways are mapped.", { coverage: 0.15, level: "low" }),
    lit: evidence("The API says how much lighting is mapped.", { coverage: 0.0002, level: "low" }),
  },
};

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

export const SUMMARY: Indicator[] = [
  indicator("reports", "Community reports", "The API found no reports here.", { value: null, available: false }),
  indicator("medical", "Medical places", "The API found 2 medical places.", { value: 2 }),
  indicator("walkways", "Walkways", "The API knows 300 m of walkways."),
];

export const SADDAR = {
  id: "node-9",
  kind: "suburb",
  name: "Saddar",
  name_en: null,
  name_ur: null,
  lat: 34.002,
  lon: 71.54,
  near_area: "Cantonment",
  near_place: null,
};

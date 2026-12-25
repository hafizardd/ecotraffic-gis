// IPCC AR6 GWP100 factors for client-side fallback during rolling deploys.
const GWP_100 = {
  co2: 1,
  ch4: 27,
  n2o: 273,
} as const;

export function calculateCo2eq(
  co2: unknown,
  ch4: unknown,
  n2o: unknown,
): number | null {
  if (
    typeof co2 !== "number" ||
    typeof ch4 !== "number" ||
    typeof n2o !== "number" ||
    !Number.isFinite(co2) ||
    !Number.isFinite(ch4) ||
    !Number.isFinite(n2o)
  ) {
    return null;
  }
  return GWP_100.co2 * co2 + GWP_100.ch4 * ch4 + GWP_100.n2o * n2o;
}

// Physical pollutants only; never include derived metrics like CO2eq here so
// physical mass totals and 100% composition bars cannot double-count.
const EMISSION_DEFINITIONS = [
  {
    key: "tsp",
    field: "total_tsp_g_per_min",
    hourlyField: "total_tsp_kg_per_hr",
    label: "TSP",
  },
  {
    key: "nox",
    field: "total_nox_g_per_min",
    hourlyField: "total_nox_kg_per_hr",
    label: "NOx",
  },
  {
    key: "so2",
    field: "total_so2_g_per_min",
    hourlyField: "total_so2_kg_per_hr",
    label: "SO₂",
  },
  {
    key: "hc",
    field: "total_hc_g_per_min",
    hourlyField: "total_hc_kg_per_hr",
    label: "HC",
  },
  {
    key: "co",
    field: "total_co_g_per_min",
    hourlyField: "total_co_kg_per_hr",
    label: "CO",
  },
  {
    key: "co2",
    field: "total_co2_g_per_min",
    hourlyField: "total_co2_kg_per_hr",
    label: "CO₂",
  },
  {
    key: "ch4",
    field: "total_ch4_g_per_min",
    hourlyField: "total_ch4_kg_per_hr",
    label: "CH₄",
  },
  {
    key: "n2o",
    field: "total_n2o_g_per_min",
    hourlyField: "total_n2o_kg_per_hr",
    label: "N₂O",
  },
] as const;

export const CO2EQ_DEFINITION = {
  key: "co2eq",
  field: "total_co2eq_g_per_min",
  hourlyField: "total_co2eq_kg_per_hr",
  label: "CO₂eq",
} as const;

type PhysicalEmissionKey = (typeof EMISSION_DEFINITIONS)[number]["key"];

// CO₂ leads as the headline pollutant; the rest follow by typical mass.
const DISPLAY_ORDER: PhysicalEmissionKey[] = [
  "co2",
  "co",
  "nox",
  "tsp",
  "so2",
  "hc",
  "ch4",
  "n2o",
];

export const ORDERED_POLLUTANTS = [...EMISSION_DEFINITIONS].sort(
  (a, b) => DISPLAY_ORDER.indexOf(a.key) - DISPLAY_ORDER.indexOf(b.key),
);

export const EMISSION_SERIES_DEFINITIONS = [
  ...EMISSION_DEFINITIONS,
  CO2EQ_DEFINITION,
] as const;

// CO₂eq sits right next to CO₂ for easy comparison in lists and trend toggles.
export const ORDERED_EMISSIONS = [
  ORDERED_POLLUTANTS[0],
  CO2EQ_DEFINITION,
  ...ORDERED_POLLUTANTS.slice(1),
] as const;

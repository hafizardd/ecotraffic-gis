export const EMISSION_DEFINITIONS = [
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

export type EmissionKey = (typeof EMISSION_DEFINITIONS)[number]["key"];

// CO₂ leads as the headline pollutant; the rest follow by typical mass.
const DISPLAY_ORDER: EmissionKey[] = [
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

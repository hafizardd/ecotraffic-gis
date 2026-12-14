// Human place names are invariant across languages; internal camera and
// segment identifiers are never shown in the interface.
export const LOCATION = {
    name: "Simpang Balaikota",
    road: "Jalan Kenari",
} as const;

export const LOCATION_LINE = `${LOCATION.name} · ${LOCATION.road}`;

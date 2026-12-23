export type BasemapStyle = "light" | "dark";

const PRIMARY_BASEMAP_STYLES: Record<BasemapStyle, string> = {
  light: "https://basemaps.cartocdn.com/gl/voyager-gl-style/style.json",
  dark: "https://basemaps.cartocdn.com/gl/dark-matter-gl-style/style.json",
};

const FALLBACK_BASEMAP_STYLES: Record<BasemapStyle, string> = {
  light: "https://tiles.openfreemap.org/styles/liberty",
  dark: "https://basemaps.cartocdn.com/gl/dark-matter-nolabels-gl-style/style.json",
};

export function resolveBasemapStyle(
  style: BasemapStyle,
  useFallback: boolean = false,
): string {
  return useFallback
    ? FALLBACK_BASEMAP_STYLES[style]
    : PRIMARY_BASEMAP_STYLES[style];
}

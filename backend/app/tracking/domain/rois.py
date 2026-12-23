"""Region-of-interest polygons for CCTV tracking verification.

Relative coords (0.0-1.0) so one polygon works across resolutions.
(0,0) = top-left. Keep 4-8 points.
"""

ROIS = {
    "jl_balaikota_timur": [
        (0.03, 0.63),
        (0.38, 0.33),
        (0.60, 0.16),
        (0.79, 0.18),
        (0.70, 0.45),
        (0.50, 0.99),
    ],
}
FILL = (
    0,
    255,
    0,
    80,
)  # ponytail: fixed green fill; per-camera colors if boxes get confusing.

# Added on each side of the ROI's bounding box, as a fraction of the frame.
_CROP_MARGIN = (0.05, 0.08)

# DB camera_id slug -> ROIS key (user keys kept verbatim).
ROI_ALIASES = {
    "atcs_balaikota_timur": "jl_balaikota_timur",
}


def resolve(camera_id: str | None) -> str | None:
    """Map a DB camera slug to a ROIS key, or None if no ROI."""
    if not camera_id:
        return None
    key = ROI_ALIASES.get(camera_id, camera_id)
    return key if key in ROIS else None


def to_normalized(camera_id: str | None) -> list[tuple[float, float]] | None:
    key = resolve(camera_id)
    return list(ROIS[key]) if key else None


def crop_box(w: int, h: int, camera_id: str | None) -> tuple[int, int, int, int]:
    """Pixels the detector looks at: the ROI plus a margin, or the whole frame.

    The margin keeps vehicles whose center is inside the ROI from being cut off.
    """
    points = to_normalized(camera_id)
    if points is None:
        return 0, 0, w, h
    xs, ys = zip(*points, strict=True)
    return (
        int(max(0.0, min(xs) - _CROP_MARGIN[0]) * w),
        int(max(0.0, min(ys) - _CROP_MARGIN[1]) * h),
        int(min(1.0, max(xs) + _CROP_MARGIN[0]) * w),
        int(min(1.0, max(ys) + _CROP_MARGIN[1]) * h),
    )


def _to_polygon(w: int, h: int, camera: str) -> list[tuple[int, int]]:
    pts = [
        (min(w, max(0, int(xr * w))), min(h, max(0, int(yr * h))))
        for xr, yr in ROIS[camera]
    ]
    assert len(pts) >= 3, f"ROI needs >=3 points: {camera}"
    return pts


def to_polygon_for_camera(
    w: int, h: int, camera_id: str | None
) -> list[tuple[int, int]] | None:
    key = resolve(camera_id)
    return _to_polygon(w, h, key) if key else None

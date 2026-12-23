"""Idempotent road-segment and camera mapping seed helpers."""

import json
import logging
from pathlib import Path

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from app.cameras.domain import CAMERAS

logger = logging.getLogger(__name__)
GEOJSON_PATH = (
    Path(__file__).resolve().parents[2] / "data" / "road_segments_scored.geojson"
)
SEGMENT_ID = "SEG-0137"


def load_segment_features(path: Path = GEOJSON_PATH) -> list[dict]:
    with path.open(encoding="utf-8") as handle:
        collection = json.load(handle)
    if collection.get("type") != "FeatureCollection":
        raise ValueError("segment GeoJSON must be a FeatureCollection")
    features = [
        feature
        for feature in collection["features"]
        if feature.get("properties", {}).get("segment_id") == SEGMENT_ID
    ]
    if not features:
        raise ValueError(f"segment GeoJSON must contain {SEGMENT_ID}")
    return features


async def seed_road_segments(
    session: AsyncSession, path: Path = GEOJSON_PATH
) -> tuple[int, int]:
    inserted = skipped = 0
    for feature in load_segment_features(path):
        props = feature.get("properties", {})
        if feature.get("geometry", {}).get("type") != "LineString":
            raise ValueError(
                "each segment feature requires a LineString and segment_id"
            )
        result = await session.execute(
            text("""
            INSERT INTO road_segments (id, road_segment_id, name, geometry, length_km, spatial_metadata)
            VALUES (gen_random_uuid(), :segment_id, :name,
                    ST_SetSRID(ST_GeomFromGeoJSON(:geometry), 4326), :length_km, CAST(:metadata AS jsonb))
            ON CONFLICT (road_segment_id) DO NOTHING
        """),
            {
                "segment_id": SEGMENT_ID,
                "name": props.get("nama_ruas", SEGMENT_ID),
                "geometry": json.dumps(feature["geometry"]),
                "length_km": float(props.get("length_km", 0)),
                "metadata": json.dumps(
                    {
                        "source": "geojson_import",
                        "priority_tier": props.get("priority_tier"),
                        "volume_per_hour": props.get("volume_per_hour"),
                    }
                ),
            },
        )
        if result.rowcount:  # ty: ignore[missing-attribute]
            inserted += 1
        else:
            skipped += 1
    await session.commit()
    logger.info(
        "road segment seed complete: %s inserted, %s skipped", inserted, skipped
    )
    return inserted, skipped


async def seed_camera_segment_mappings(session: AsyncSession) -> int:
    """Keep exactly one active mapping per seeded camera to SEG-0137."""
    created = 0
    for camera in CAMERAS:
        camera_id = camera["camera_id"]
        await session.execute(
            text("""
            UPDATE camera_road_segments existing
            SET is_active = false, valid_to = COALESCE(valid_to, now())
            FROM cameras c
            WHERE c.id = existing.camera_id
              AND c.camera_id = :camera_id
              AND existing.is_active = true
              AND existing.road_segment_id <> (SELECT id FROM road_segments WHERE road_segment_id = :segment_id)
        """),
            {"camera_id": camera_id, "segment_id": SEGMENT_ID},
        )
        reactivated = await session.execute(
            text("""
            UPDATE camera_road_segments
            SET is_active = true, valid_to = NULL
            WHERE camera_id = (SELECT id FROM cameras WHERE camera_id = :camera_id)
              AND road_segment_id = (SELECT id FROM road_segments WHERE road_segment_id = :segment_id)
              AND lane_or_stream_id = 'default' AND valid_from IS NULL
        """),
            {"camera_id": camera_id, "segment_id": SEGMENT_ID},
        )
        if reactivated.rowcount == 0:  # ty: ignore[missing-attribute]
            result = await session.execute(
                text("""
                INSERT INTO camera_road_segments (id, camera_id, road_segment_id, lane_or_stream_id, is_active)
                SELECT gen_random_uuid(), c.id, s.id, 'default', true
                FROM cameras c CROSS JOIN road_segments s
                WHERE c.camera_id = :camera_id AND s.road_segment_id = :segment_id
                  AND NOT EXISTS (
                      SELECT 1 FROM camera_road_segments existing
                      WHERE existing.camera_id = c.id AND existing.road_segment_id = s.id
                        AND existing.lane_or_stream_id = 'default' AND existing.valid_from IS NULL
                  )
            """),
                {"camera_id": camera_id, "segment_id": SEGMENT_ID},
            )
            created += max(result.rowcount, 0)  # ty: ignore[missing-attribute]
        logger.info(
            "camera_segment_mapping_seeded",
            extra={"camera_id": camera_id, "segment_id": SEGMENT_ID},
        )
    await session.commit()
    logger.info("camera segment mapping seed complete: %s created", created)
    return created

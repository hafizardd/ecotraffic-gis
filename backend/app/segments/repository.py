import json
import logging
import uuid
from collections.abc import Callable
from contextlib import AbstractContextManager
from pathlib import Path

from sqlalchemy import func, select, text
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import Session, aliased

from app.cameras.domain import CAMERAS
from app.cameras.model import Camera
from app.core.config import settings
from app.core.database import get_sync_db
from app.segments.domain import SEGMENT_ID, CameraSegmentMapping
from app.segments.model import CameraRoadSegment, RoadSegment

logger = logging.getLogger(__name__)
GEOJSON_PATH = (
    Path(__file__).resolve().parents[2] / "data" / "road_segments_scored.geojson"
)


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


def _live_segments_filter(query):
    """Scope segment reads to the road segment(s) mapped to the monitored camera."""
    live_segment_ids = (
        select(CameraRoadSegment.road_segment_id)
        .join(Camera, Camera.id == CameraRoadSegment.camera_id)
        .where(CameraRoadSegment.is_active.is_(True))
        .where(Camera.camera_id.in_(settings.track_cams_list))
    )
    return query.where(RoadSegment.id.in_(live_segment_ids))


class SegmentRepository:
    def __init__(self, db: AsyncSession) -> None:
        self.db = db

    async def get(self, road_segment_id: str) -> RoadSegment | None:
        result = await self.db.execute(
            select(RoadSegment).where(RoadSegment.road_segment_id == road_segment_id)
        )
        return result.scalar_one_or_none()

    async def list_all(self) -> list[RoadSegment]:
        result = await self.db.execute(select(RoadSegment))
        return list(result.scalars().all())

    async def list_live(self) -> list[RoadSegment]:
        result = await self.db.execute(
            _live_segments_filter(select(RoadSegment)).order_by(
                RoadSegment.road_segment_id
            )
        )
        return list(result.scalars().all())

    async def list_live_with_geojson(self) -> list[tuple[RoadSegment, dict]]:
        query = _live_segments_filter(
            select(
                RoadSegment,
                text("ST_AsGeoJSON(road_segments.geometry)::json as geojson"),
            )
        ).order_by(RoadSegment.road_segment_id)
        rows = (await self.db.execute(query)).all()
        return [(segment, geometry) for segment, geometry in rows]

    async def list_road_segment_ids(self) -> list[str]:
        result = await self.db.execute(select(RoadSegment.road_segment_id))
        return list(result.scalars().all())

    async def list_mapped_ids(self) -> set[uuid.UUID]:
        result = await self.db.execute(
            select(CameraRoadSegment.road_segment_id).where(
                CameraRoadSegment.is_active.is_(True)
            )
        )
        return set(result.scalars().all())

    async def nearest_by_segment(
        self, missing_ids: list[str], source_ids: list[str]
    ) -> dict[str, str]:
        """Nearest observed segment for each segment without its own fact."""
        if not missing_ids or not source_ids:
            return {}
        target, source = aliased(RoadSegment), aliased(RoadSegment)
        # Correlated scalar subquery (not a cross join) so no cartesian-product
        # warning is emitted and the planner picks one nearest source per target.
        nearest = (
            select(source.road_segment_id)
            .where(source.road_segment_id.in_(source_ids))
            .order_by(func.ST_Distance(target.geometry, source.geometry))
            .limit(1)
            .correlate(target)
            .scalar_subquery()
        )
        statement = select(target.road_segment_id, nearest).where(
            target.road_segment_id.in_(missing_ids)
        )
        return {
            target_id: source_id
            for target_id, source_id in (await self.db.execute(statement)).all()
            if source_id is not None
        }

    async def seed_segments(self, path: Path = GEOJSON_PATH) -> tuple[int, int]:
        inserted = skipped = 0
        for feature in load_segment_features(path):
            props = feature.get("properties", {})
            if feature.get("geometry", {}).get("type") != "LineString":
                raise ValueError(
                    "each segment feature requires a LineString and segment_id"
                )
            result = await self.db.execute(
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
        await self.db.commit()
        logger.info(
            "road segment seed complete: %s inserted, %s skipped", inserted, skipped
        )
        return inserted, skipped

    async def seed_camera_mappings(self) -> int:
        """Keep exactly one active mapping per seeded camera to SEG-0137."""
        created = 0
        for camera in CAMERAS:
            camera_id = camera["camera_id"]
            await self.db.execute(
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
            reactivated = await self.db.execute(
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
                result = await self.db.execute(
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
        await self.db.commit()
        logger.info("camera segment mapping seed complete: %s created", created)
        return created


class SyncSegmentRepository:
    def __init__(
        self,
        session_factory: Callable[[], AbstractContextManager[Session]] = get_sync_db,
    ) -> None:
        self.session_factory = session_factory

    def list_mapped(self) -> list[RoadSegment]:
        """Segments with an active camera mapping."""
        with self.session_factory() as db:
            result = db.execute(
                select(RoadSegment).where(
                    RoadSegment.id.in_(
                        select(CameraRoadSegment.road_segment_id).where(
                            CameraRoadSegment.is_active.is_(True)
                        )
                    )
                )
            )
            return list(result.scalars().all())

    def list_active_mappings(self) -> list[CameraSegmentMapping]:
        with self.session_factory() as db:
            rows = db.execute(
                select(
                    Camera.camera_id,
                    RoadSegment.road_segment_id,
                    CameraRoadSegment.lane_or_stream_id,
                    CameraRoadSegment.is_active,
                    CameraRoadSegment.valid_from,
                    CameraRoadSegment.valid_to,
                )
                .join(CameraRoadSegment, CameraRoadSegment.camera_id == Camera.id)
                .join(RoadSegment, CameraRoadSegment.road_segment_id == RoadSegment.id)
                .where(CameraRoadSegment.is_active.is_(True))
            ).all()
        return [CameraSegmentMapping(*row) for row in rows]

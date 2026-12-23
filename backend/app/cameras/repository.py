import logging
import uuid
from collections.abc import Callable
from contextlib import AbstractContextManager

from sqlalchemy import select, text
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import Session

from app.cameras.domain import CAMERAS, CameraSource
from app.cameras.model import Camera
from app.core.config import settings
from app.core.database import get_sync_db

logger = logging.getLogger(__name__)


class CameraRepository:
    def __init__(self, db: AsyncSession) -> None:
        self.db = db

    async def get(self, camera_id: str) -> Camera | None:
        result = await self.db.execute(
            select(Camera).where(Camera.camera_id == camera_id)
        )
        return result.scalar_one_or_none()

    async def list_live_with_geojson(self) -> list[tuple[Camera, dict]]:
        query = (
            select(Camera, text("ST_AsGeoJSON(cameras.location)::json as geojson"))
            .where(Camera.is_active == True)
            .where(Camera.camera_id.in_(settings.track_cams_list))
        )
        result = await self.db.execute(query.order_by(Camera.created_at))
        return [(camera, geojson) for camera, geojson in result.all()]

    async def list_active_tracked(self) -> list[Camera]:
        result = await self.db.execute(
            select(Camera)
            .where(Camera.is_active == True)
            .where(Camera.camera_id.in_(settings.track_cams_list))
        )
        return list(result.scalars().all())

    async def get_active_tracked_id(self) -> uuid.UUID | None:
        result = await self.db.execute(
            select(Camera.id)
            .where(Camera.is_active.is_(True))
            .where(Camera.camera_id.in_(settings.track_cams_list))
            .order_by(Camera.created_at)
            .limit(1)
        )
        return result.scalar_one_or_none()

    async def seed(self) -> None:
        """Insert the known cameras; safe to run multiple times."""
        inserted = 0
        skipped = 0

        for cam in CAMERAS:
            # WKT Point format: 'POINT(longitude latitude)'
            point_wkt = f"SRID=4326;POINT({cam['longitude']} {cam['latitude']})"

            result = await self.db.execute(
                text("""
                    INSERT INTO cameras (id, name, camera_id, stream_url, referer, location, is_active, data_source)
                    VALUES (
                        gen_random_uuid(),
                        :name,
                        :camera_id,
                        :stream_url,
                        :referer,
                        ST_GeomFromEWKT(:location),
                        :is_active,
                        :data_source
                    )
                    ON CONFLICT (camera_id) DO NOTHING
                """),
                {
                    "name": cam["name"],
                    "camera_id": cam["camera_id"],
                    "stream_url": cam["stream_url"],
                    "referer": cam["referer"],
                    "location": point_wkt,
                    "is_active": cam["is_active"],
                    "data_source": "LIVE",
                },
            )

            if result.rowcount == 1:  # ty: ignore[missing-attribute]
                inserted += 1
                logger.info(f"  Inserted: {cam['camera_id']}")
            else:
                skipped += 1
                logger.info(f"  Skipped (already exists): {cam['camera_id']}")

        await self.db.commit()
        logger.info(f"Seed complete - {inserted} inserted, {skipped} skipped.")


class SyncCameraRepository:
    def __init__(
        self,
        session_factory: Callable[[], AbstractContextManager[Session]] = get_sync_db,
    ) -> None:
        self.session_factory = session_factory

    def get_active_source(self, camera_id: str) -> CameraSource | None:
        """Return the active camera source needed by processing workers."""

        with self.session_factory() as db:
            camera = (
                db.execute(select(Camera).where(Camera.camera_id == camera_id))
                .scalars()
                .first()
            )

            if camera is None or not camera.is_active:
                return None

            return CameraSource(
                id=camera.id,
                camera_id=camera.camera_id,
                stream_url=camera.stream_url,
                referer=camera.referer,
            )

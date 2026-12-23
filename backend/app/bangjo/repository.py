import logging
import uuid
from datetime import datetime

import redis.asyncio as aioredis
from sqlalchemy import Float, Row, RowMapping, cast, func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.analytics.domain import VEHICLE_KEYS
from app.cameras.model import Camera
from app.core.config import settings
from app.emissions.domain.tier2_factors import POLLUTANTS
from app.emissions.model import SegmentEmission, SegmentTrafficObservationRecord
from app.emissions.repository import rate, source_mode_expression

logger = logging.getLogger(__name__)


class BangJoRepository:
    def __init__(self, db: AsyncSession) -> None:
        self.db = db

    async def tracked_camera(self) -> Camera | None:
        result = await self.db.execute(
            select(Camera)
            .where(Camera.camera_id.in_(settings.track_cams_list))
            .order_by(Camera.created_at)
            .limit(1)
        )
        return result.scalar_one_or_none()

    async def facts_since(
        self, segment_id: uuid.UUID, start: datetime
    ) -> list[SegmentEmission]:
        """Every stored fact for the segment from ``start`` on, oldest first."""
        result = await self.db.execute(
            select(SegmentEmission)
            .where(
                SegmentEmission.road_segment_id == segment_id,
                SegmentEmission.period_start >= start,
                source_mode_expression().notin_(["SYNTHETIC"]),
            )
            .order_by(SegmentEmission.period_start)
        )
        return list(result.scalars().all())

    async def history_means(self, segment_id: uuid.UUID) -> RowMapping:
        """Mean volume, VKT and pollutant rates over every stored fact for the segment."""
        result = await self.db.execute(
            select(
                func.count().label("sample_count"),
                func.min(SegmentEmission.period_start).label("first_observed_at"),
                func.max(SegmentEmission.period_end).label("last_observed_at"),
                *[
                    func.avg(
                        cast(SegmentEmission.volume_per_hour[key].astext, Float)
                    ).label(f"{key}_veh_h")
                    for key in VEHICLE_KEYS
                ],
                *[
                    func.avg(cast(SegmentEmission.vkt_km_h[key].astext, Float)).label(
                        f"{key}_vkt"
                    )
                    for key in VEHICLE_KEYS
                ],
                *[
                    func.avg(
                        rate(SegmentEmission.pollutant_totals_g_h, pollutant)
                    ).label(pollutant.lower())
                    for pollutant in POLLUTANTS
                ],
            ).where(
                SegmentEmission.road_segment_id == segment_id,
                source_mode_expression().notin_(["SYNTHETIC"]),
            )
        )
        return result.mappings().one()

    async def interval_counts_since(
        self, segment_id: uuid.UUID, start: datetime
    ) -> list[Row[tuple[datetime, dict, float]]]:
        result = await self.db.execute(
            select(
                SegmentTrafficObservationRecord.captured_at,
                SegmentTrafficObservationRecord.raw_detected_count,
                SegmentTrafficObservationRecord.observation_duration_seconds,
            ).where(
                SegmentTrafficObservationRecord.road_segment_id == segment_id,
                SegmentTrafficObservationRecord.captured_at >= start,
                SegmentTrafficObservationRecord.vehicle_count_semantics
                == "interval_count",
            )
        )
        return list(result.all())


class AnswerCache:
    """Answers are only cached with Redis, and a cache failure never fails a chat."""

    def __init__(self, redis: aioredis.Redis | None) -> None:
        self.redis = redis

    async def get(self, key: str) -> str | None:
        if self.redis is None:
            return None
        try:
            value = await self.redis.get(key)
            return value.decode() if isinstance(value, bytes) else value
        except Exception:
            logger.warning("bangjo_cache_get_failed", exc_info=True)
            return None

    async def set(self, key: str, value: str, ttl_seconds: int) -> None:
        if self.redis is None:
            return
        try:
            await self.redis.setex(key, ttl_seconds, value)
        except Exception:
            logger.warning("bangjo_cache_set_failed", exc_info=True)

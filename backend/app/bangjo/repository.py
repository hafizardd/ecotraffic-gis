import logging
import uuid
from collections.abc import Iterable
from datetime import datetime
from itertools import chain

import redis.asyncio as aioredis
from sqlalchemy import Boolean, Float, RowMapping, cast, func, select
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.ext.asyncio import AsyncSession

from app.analytics.domain import VEHICLE_KEYS, AnalyticsFilter
from app.analytics.repository import fact_query
from app.cameras.model import Camera
from app.core.config import settings
from app.emissions.domain.tier2_factors import POLLUTANTS
from app.emissions.model import SegmentEmission, SegmentTrafficObservationRecord
from app.emissions.repository import co2eq_rate, rate, source_mode_expression

logger = logging.getLogger(__name__)


async def tracked_camera(db: AsyncSession) -> Camera | None:
    result = await db.execute(
        select(Camera)
        .where(Camera.camera_id.in_(settings.track_cams_list))
        .order_by(Camera.created_at)
        .limit(1)
    )
    return result.scalar_one_or_none()


async def hourly_facts(
    db: AsyncSession, segment_id: uuid.UUID, start: datetime, end: datetime
) -> list[RowMapping]:
    """Mean rates per clock hour, from the same facts as the analytics trend chart."""
    facts = (
        fact_query(
            AnalyticsFilter(start, end, source_mode="CSV_AND_LIVE"),
            columns=(
                SegmentEmission.period_start,
                SegmentEmission.pollutant_totals_g_h,
                SegmentEmission.volume_per_hour,
                SegmentEmission.ahp_metadata,
            ),
            include_metadata_labels=False,
        )
        .where(SegmentEmission.road_segment_id == segment_id)
        .cte("facts")
    )
    hour = func.date_trunc("hour", facts.c.period_start).label("period_start")
    interpolated = facts.c.ahp_metadata["calculation_metadata"][
        "is_interpolated"
    ].astext.cast(Boolean)
    result = await db.execute(
        select(
            hour,
            _hourly_means(facts.c.pollutant_totals_g_h, POLLUTANTS).label(
                "pollutant_totals_g_h"
            ),
            _hourly_means(facts.c.volume_per_hour, VEHICLE_KEYS).label(
                "volume_per_hour"
            ),
            func.jsonb_build_object(
                "is_interpolated",
                func.coalesce(func.bool_or(interpolated), False),
                type_=JSONB,
            ).label("calculation_metadata"),
        )
        .group_by(hour)
        .order_by(hour)
    )
    return list(result.mappings().all())


def _hourly_means(column, keys: Iterable[str]):
    """The JSON column's shape again, holding the mean of each key."""
    means = [(key, func.avg(cast(column[key].astext, Float))) for key in keys]
    return func.jsonb_build_object(*chain.from_iterable(means), type_=JSONB)


async def history_means(db: AsyncSession, segment_id: uuid.UUID) -> RowMapping:
    """Mean volume, VKT and pollutant rates over every stored fact for the segment."""
    result = await db.execute(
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
                func.avg(rate(SegmentEmission.pollutant_totals_g_h, pollutant)).label(
                    pollutant.lower()
                )
                for pollutant in POLLUTANTS
            ],
            func.avg(co2eq_rate(SegmentEmission.pollutant_totals_g_h)).label("co2eq"),
        ).where(
            SegmentEmission.road_segment_id == segment_id,
            source_mode_expression().notin_(["SYNTHETIC"]),
        )
    )
    return result.mappings().one()


async def hourly_interval_counts_since(
    db: AsyncSession, segment_id: uuid.UUID, start: datetime
) -> list[RowMapping]:
    """Aggregate interval crossings per WIB hour directly in SQL."""
    hour_wib = func.date_trunc(
        "hour",
        func.timezone("Asia/Jakarta", SegmentTrafficObservationRecord.captured_at),
    ).label("hour_wib")
    raw_counts = SegmentTrafficObservationRecord.raw_detected_count
    result = await db.execute(
        select(
            hour_wib,
            func.sum(
                func.coalesce(
                    SegmentTrafficObservationRecord.observation_duration_seconds, 0.0
                )
            ).label("duration_seconds"),
            *[
                func.sum(func.coalesce(cast(raw_counts[key].astext, Float), 0.0)).label(
                    key
                )
                for key in VEHICLE_KEYS
            ],
        )
        .where(
            SegmentTrafficObservationRecord.road_segment_id == segment_id,
            SegmentTrafficObservationRecord.captured_at >= start,
            SegmentTrafficObservationRecord.vehicle_count_semantics == "interval_count",
        )
        .group_by(hour_wib)
        .order_by(hour_wib)
    )
    return list(result.mappings().all())


# Answers are only cached with Redis, and a cache failure never fails a chat.
async def get_cached_answer(redis: aioredis.Redis | None, key: str) -> str | None:
    if redis is None:
        return None
    try:
        value = await redis.get(key)
        return value.decode() if isinstance(value, bytes) else value
    except Exception:
        logger.warning("bangjo_cache_get_failed", exc_info=True)
        return None


async def cache_answer(
    redis: aioredis.Redis | None, key: str, value: str, ttl_seconds: int
) -> None:
    if redis is None:
        return
    try:
        await redis.setex(key, ttl_seconds, value)
    except Exception:
        logger.warning("bangjo_cache_set_failed", exc_info=True)

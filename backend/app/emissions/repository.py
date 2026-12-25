"""Stored emissions: camera windows, segment observations and the segment ledger."""

import threading
import uuid
from collections.abc import Generator, Iterable
from contextlib import contextmanager
from datetime import datetime
from typing import Any

from sqlalchemy import Float, case, cast, func, select, text
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.database import SyncSessions, get_sync_engine
from app.emissions.domain.camera_aggregation import AggregatedEmission
from app.emissions.domain.gwp import GWP_100
from app.emissions.domain.segment_observation import SegmentTrafficObservation
from app.emissions.domain.tier2_factors import POLLUTANTS, VEHICLE_CATEGORIES
from app.emissions.model import (
    Emission,
    EmissionAggregate,
    SegmentEmission,
    SegmentTrafficObservationRecord,
)
from app.segments.model import RoadSegment

# Cross-process guard: the tracker reconciles inline and Celery beat reconciles on a
# schedule. Only one may write the ledger at a time, or both insert the same window.
_ADVISORY_LOCK_KEY = 0x5E6E_0137
_local_lock = threading.Lock()


def source_mode_expression():
    metadata = SegmentEmission.ahp_metadata
    # All legacy data_source=HISTORICAL rows came from the repository's random
    # backfill generator. Explicit source_mode wins for future real imports.
    return func.coalesce(
        metadata["source_mode"].astext,
        case(
            (metadata["data_source"].astext == "HISTORICAL", "SYNTHETIC"),
            else_=metadata["data_source"].astext,
        ),
        "HISTORICAL",
    )


def rate(column, pollutant: str):
    # Missing old pollutant values stay null; absence must never become zero.
    return cast(column[pollutant].astext, Float) / 1000.0


def co2eq_rate(column):
    """Derived IPCC AR6 GWP100 CO2eq rate in kg/h; NULL propagates if any term is NULL."""
    return (
        GWP_100["CO2"] * rate(column, "CO2")
        + GWP_100["CH4"] * rate(column, "CH4")
        + GWP_100["N2O"] * rate(column, "N2O")
    )


async def latest_by_camera(
    db: AsyncSession, camera_ids: list[uuid.UUID]
) -> dict[uuid.UUID, Emission]:
    if not camera_ids:
        return {}
    result = await db.execute(
        select(Emission)
        .where(Emission.camera_id.in_(camera_ids))
        .order_by(Emission.camera_id, Emission.timestamp.desc())
        .distinct(Emission.camera_id)
    )
    return {emission.camera_id: emission for emission in result.scalars().all()}


async def list_camera_history(
    db: AsyncSession, camera_id: uuid.UUID, limit: int
) -> list[Emission | EmissionAggregate]:
    # Read aggregated windows plus existing legacy rows. New worker output is
    # aggregate-only, while rows created before this migration remain visible.
    aggregate_result = await db.execute(
        select(EmissionAggregate)
        .where(EmissionAggregate.camera_id == camera_id)
        .order_by(EmissionAggregate.period_end.desc())
        .limit(limit)
    )
    legacy_result = await db.execute(
        select(Emission)
        .where(Emission.camera_id == camera_id)
        .order_by(Emission.timestamp.desc())
        .limit(limit)
    )
    return [*aggregate_result.scalars().all(), *legacy_result.scalars().all()]


async def latest_aggregate(
    db: AsyncSession, camera_id: uuid.UUID
) -> EmissionAggregate | None:
    result = await db.execute(
        select(EmissionAggregate)
        .where(EmissionAggregate.camera_id == camera_id)
        .order_by(EmissionAggregate.period_end.desc())
        .limit(1)
    )
    return result.scalar_one_or_none()


async def latest_observed_facts(
    db: AsyncSession, road_segment_id: str | None = None
) -> dict[str, SegmentEmission]:
    """Newest non-SYNTHETIC fact per road segment (or for one segment)."""
    statement = (
        select(RoadSegment.road_segment_id, SegmentEmission)
        .join(SegmentEmission, SegmentEmission.road_segment_id == RoadSegment.id)
        .where(source_mode_expression().notin_(["SYNTHETIC"]))
        .distinct(SegmentEmission.road_segment_id)
        .order_by(
            SegmentEmission.road_segment_id,
            SegmentEmission.period_end.desc(),
            SegmentEmission.calculation_version.desc(),
            SegmentEmission.calculated_at.desc(),
        )
    )
    if road_segment_id is not None:
        statement = statement.where(RoadSegment.road_segment_id == road_segment_id)
    return {
        segment_id: emission
        for segment_id, emission in (await db.execute(statement)).all()
    }


def _json_sum_expression(column, keys: tuple[str, ...]):
    """Sum numeric keys from a plain JSON or JSONB object without lateral joins."""
    terms = [func.coalesce(cast(column[key].astext, Float), 0.0) for key in keys]
    total = terms[0]
    for term in terms[1:]:
        total = total + term
    return total


async def list_hourly_segment_history(
    db: AsyncSession,
    segment_id: str | None,
    start: datetime | None,
    end: datetime | None,
) -> list[dict[str, Any]]:
    """Aggregate hourly segment emission and volume means directly in SQL."""
    bucket_start = func.date_trunc("hour", SegmentEmission.period_end).label(
        "bucket_start"
    )
    total_emission = _json_sum_expression(
        SegmentEmission.pollutant_totals_g_h, POLLUTANTS
    )
    total_volume = _json_sum_expression(
        SegmentEmission.volume_per_hour, VEHICLE_CATEGORIES
    )
    stmt = (
        select(
            bucket_start,
            RoadSegment.road_segment_id.label("segment_id"),
            func.avg(total_emission).label("avg_total_emission_g_h"),
            func.avg(total_volume).label("avg_volume_per_hour"),
            func.count().label("sample_count"),
        )
        .join(SegmentEmission, SegmentEmission.road_segment_id == RoadSegment.id)
        .group_by(bucket_start, RoadSegment.road_segment_id)
        .order_by(bucket_start, RoadSegment.road_segment_id)
    )
    if segment_id:
        stmt = stmt.where(RoadSegment.road_segment_id == segment_id)
    if start:
        stmt = stmt.where(SegmentEmission.period_end >= start)
    if end:
        stmt = stmt.where(SegmentEmission.period_end <= end)
    rows = (await db.execute(stmt)).mappings().all()
    return [
        {
            "bucket_start": (
                row["bucket_start"].isoformat()
                if isinstance(row["bucket_start"], datetime)
                else row["bucket_start"]
            ),
            "segment_id": row["segment_id"],
            "avg_total_emission_g_h": float(row["avg_total_emission_g_h"] or 0.0),
            "avg_volume_per_hour": float(row["avg_volume_per_hour"] or 0.0),
            "sample_count": int(row["sample_count"]),
        }
        for row in rows
    ]


async def latest_observation_times(db: AsyncSession) -> dict[uuid.UUID, datetime]:
    result = await db.execute(
        select(
            SegmentTrafficObservationRecord.road_segment_id,
            func.max(SegmentTrafficObservationRecord.captured_at),
        ).group_by(SegmentTrafficObservationRecord.road_segment_id)
    )
    return {segment_id: captured_at for segment_id, captured_at in result.all()}


async def latest_calculation_times(db: AsyncSession) -> dict[uuid.UUID, datetime]:
    result = await db.execute(
        select(
            SegmentEmission.road_segment_id,
            func.max(SegmentEmission.calculated_at),
        ).group_by(SegmentEmission.road_segment_id)
    )
    return {segment_id: calculated_at for segment_id, calculated_at in result.all()}


def save_aggregates(
    open_db: SyncSessions, aggregates: Iterable[AggregatedEmission]
) -> int:
    rows = [aggregate_row(aggregate) for aggregate in aggregates]
    if not rows:
        return 0

    statement = insert(EmissionAggregate).values(rows)
    update_values = {
        column: getattr(statement.excluded, column)
        for column in rows[0]
        if column not in {"id", "camera_id", "period_start"}
    }
    statement = statement.on_conflict_do_update(
        constraint="uq_emission_aggregates_camera_period_start",
        set_=update_values,
    )
    with open_db() as db:
        db.execute(statement)
    return len(rows)


def save_observation(
    open_db: SyncSessions,
    observation: SegmentTrafficObservation,
    camera_database_id: str,
    road_segment_database_id: uuid.UUID | None = None,
) -> uuid.UUID:
    with open_db() as db:
        if road_segment_database_id is None:
            segment = db.execute(
                select(RoadSegment.id).where(
                    RoadSegment.road_segment_id == observation.road_segment_id
                )
            ).scalar_one()
            road_segment_database_id = getattr(segment, "id", segment)
        db.add(
            SegmentTrafficObservationRecord(
                **observation_row(
                    observation,
                    road_segment_database_id=road_segment_database_id,
                    camera_database_id=camera_database_id,
                )
            )
        )
        db.flush()
    return road_segment_database_id


def last_live_period_start(
    open_db: SyncSessions, segment_id: uuid.UUID
) -> datetime | None:
    with open_db() as db:
        return db.execute(
            select(func.max(SegmentEmission.period_start)).where(
                SegmentEmission.road_segment_id == segment_id,
                SegmentEmission.calculation_version == 2,
                SegmentEmission.ahp_metadata["source_mode"].astext == "LIVE",
            )
        ).scalar_one()


def first_observation_at(
    open_db: SyncSessions, segment_id: uuid.UUID, since: datetime | None = None
) -> datetime | None:
    statement = select(func.min(SegmentTrafficObservationRecord.captured_at)).where(
        SegmentTrafficObservationRecord.road_segment_id == segment_id
    )
    if since:
        statement = statement.where(
            SegmentTrafficObservationRecord.captured_at >= since
        )
    with open_db() as db:
        return db.execute(statement).scalar_one()


def list_observations(
    open_db: SyncSessions, segment_id: uuid.UUID, start: datetime, end: datetime
) -> list[SegmentTrafficObservationRecord]:
    with open_db() as db:
        result = db.execute(
            select(SegmentTrafficObservationRecord).where(
                SegmentTrafficObservationRecord.road_segment_id == segment_id,
                SegmentTrafficObservationRecord.captured_at >= start,
                SegmentTrafficObservationRecord.captured_at < end,
            )
        )
        return list(result.scalars().all())


def list_segment_emissions(
    open_db: SyncSessions, segment_id: uuid.UUID, start: datetime, end: datetime
) -> list[SegmentEmission]:
    with open_db() as db:
        result = db.execute(
            select(SegmentEmission).where(
                SegmentEmission.road_segment_id == segment_id,
                SegmentEmission.period_start >= start,
                SegmentEmission.period_start < end,
                SegmentEmission.calculation_version == 2,
            )
        )
        return list(result.scalars().all())


def latest_live(open_db: SyncSessions, segment_id: uuid.UUID) -> SegmentEmission | None:
    with open_db() as db:
        return db.execute(
            select(SegmentEmission)
            .where(
                SegmentEmission.road_segment_id == segment_id,
                SegmentEmission.ahp_metadata["source_mode"].astext == "LIVE",
            )
            .order_by(
                SegmentEmission.period_end.desc(),
                SegmentEmission.calculation_version.desc(),
            )
            .limit(1)
        ).scalar_one_or_none()


def load_reconciliation_bounds(
    open_db: SyncSessions, segment_id: uuid.UUID, window_seconds: int
) -> tuple[datetime | None, datetime | None, datetime | None]:
    """Read last live period_start, earliest obs, and next obs since last in one trip."""
    last_live_subq = (
        select(func.max(SegmentEmission.period_start))
        .where(
            SegmentEmission.road_segment_id == segment_id,
            SegmentEmission.calculation_version == 2,
            SegmentEmission.ahp_metadata["source_mode"].astext == "LIVE",
        )
        .scalar_subquery()
    )
    earliest_subq = (
        select(func.min(SegmentTrafficObservationRecord.captured_at))
        .where(SegmentTrafficObservationRecord.road_segment_id == segment_id)
        .scalar_subquery()
    )
    next_obs_subq = (
        select(func.min(SegmentTrafficObservationRecord.captured_at))
        .where(
            SegmentTrafficObservationRecord.road_segment_id == segment_id,
            SegmentTrafficObservationRecord.captured_at
            >= last_live_subq + text(f"make_interval(secs => {int(window_seconds)})"),
        )
        .scalar_subquery()
    )
    with open_db() as db:
        last_start, earliest, next_obs = db.execute(
            select(last_live_subq, earliest_subq, next_obs_subq)
        ).one()
    return last_start, earliest, next_obs


def load_reconciliation_batch(
    open_db: SyncSessions, segment_id: uuid.UUID, start: datetime, end: datetime
) -> tuple[list[SegmentTrafficObservationRecord], dict[datetime, str | None]]:
    """Fetch window observations and only the existing observation signatures."""
    signature_expr = SegmentEmission.ahp_metadata["calculation_metadata"][
        "observation_signature"
    ].astext
    with open_db() as db:
        records = list(
            db.execute(
                select(SegmentTrafficObservationRecord).where(
                    SegmentTrafficObservationRecord.road_segment_id == segment_id,
                    SegmentTrafficObservationRecord.captured_at >= start,
                    SegmentTrafficObservationRecord.captured_at < end,
                )
            )
            .scalars()
            .all()
        )
        existing_rows = db.execute(
            select(
                SegmentEmission.period_start,
                signature_expr.label("signature"),
            ).where(
                SegmentEmission.road_segment_id == segment_id,
                SegmentEmission.period_start >= start,
                SegmentEmission.period_start < end,
                SegmentEmission.calculation_version == 2,
            )
        ).all()
    return records, {period_start: sig for period_start, sig in existing_rows}


def save_segment_emissions(
    open_db: SyncSessions, segment_id: uuid.UUID, results: Iterable[dict]
) -> int:
    """Bulk upsert segment emission windows in one transaction."""
    rows = [
        {"id": uuid.uuid4(), **_segment_emission_values(segment_id, result)}
        for result in results
    ]
    if not rows:
        return 0
    statement = insert(SegmentEmission).values(rows)
    update_values = {
        column: getattr(statement.excluded, column)
        for column in rows[0]
        if column
        not in {"id", "road_segment_id", "period_start", "calculation_version"}
    }
    statement = statement.on_conflict_do_update(
        constraint="uq_segment_emission_period_version",
        set_=update_values,
    )
    with open_db() as db:
        db.execute(statement)
    return len(rows)


def save_segment_emission(
    open_db: SyncSessions, segment_id: uuid.UUID, result: dict
) -> None:
    save_segment_emissions(open_db, segment_id, (result,))


@contextmanager
def reconciliation_lock() -> Generator[bool]:
    """Yield True when this caller owns the reconciliation; never blocks."""
    if not _local_lock.acquire(blocking=False):
        yield False
        return
    try:
        engine = get_sync_engine()
        if engine.dialect.name != "postgresql":
            yield True
            return
        # A dedicated connection holds the session-level advisory lock for the whole
        # run; ORM sessions may hop pooled connections between commits.
        with engine.connect() as connection:
            acquired = connection.execute(
                text("SELECT pg_try_advisory_lock(:key)"),
                {"key": _ADVISORY_LOCK_KEY},
            ).scalar()
            try:
                yield bool(acquired)
            finally:
                if acquired:
                    connection.execute(
                        text("SELECT pg_advisory_unlock(:key)"),
                        {"key": _ADVISORY_LOCK_KEY},
                    )
                connection.commit()
    finally:
        _local_lock.release()


def aggregate_row(aggregate: AggregatedEmission) -> dict[str, Any]:
    return {
        "id": uuid.uuid4(),
        "camera_id": uuid.UUID(aggregate.camera_database_id),
        "period_start": aggregate.period_start,
        "period_end": aggregate.period_end,
        "last_captured_at": aggregate.last_captured_at,
        "sample_count": aggregate.sample_count,
        "aggregation_method": "arithmetic_mean_of_snapshot_counts",
        "vehicle_count_semantics": "mean_observed_snapshot_count",
        "car": aggregate.mean_vehicle_counts["car"],
        "motorcycle": aggregate.mean_vehicle_counts["motorcycle"],
        "bus": aggregate.mean_vehicle_counts["bus"],
        "truck": aggregate.mean_vehicle_counts["truck"],
        **dict(aggregate.emission),
        "mean_frame_acquisition_latency_s": (
            aggregate.mean_frame_acquisition_latency_s
        ),
        "mean_queue_wait_s": aggregate.mean_queue_wait_s,
        "mean_inference_latency_s": aggregate.mean_inference_latency_s,
        "cycle_duration_s": aggregate.mean_cycle_duration_s,
    }


def observation_row(
    observation: SegmentTrafficObservation,
    *,
    road_segment_database_id: uuid.UUID | str,
    camera_database_id: uuid.UUID | str,
    ingested_at: Any = None,
) -> dict[str, Any]:
    row = {
        "id": uuid.uuid4(),
        "road_segment_id": uuid.UUID(str(road_segment_database_id)),
        "camera_id": uuid.UUID(str(camera_database_id)),
        "camera_identifier": observation.camera_id,
        "lane_or_stream_id": observation.lane_or_stream_id,
        "captured_at": observation.captured_at,
        "observation_duration_seconds": observation.observation_duration_seconds,
        "vehicle_count_semantics": observation.vehicle_count_semantics.value,
        "raw_detected_count": dict(observation.raw_detected_count),
    }
    if ingested_at is not None:
        row["ingested_at"] = ingested_at
    return row


def _segment_emission_values(segment_database_id: uuid.UUID, result: dict) -> dict:
    provenance = result.get("provenance", {})
    return {
        "road_segment_id": segment_database_id,
        "period_start": result["period_start"],
        "period_end": result["period_end"],
        "calculated_at": result["calculated_at"],
        "calculation_version": result.get("calculation_version", 1),
        "observation_duration_seconds": result["observation_duration_seconds"],
        "aggregation_policy": provenance.get(
            "aggregation_policy", "sum_independent_streams"
        ),
        "source_cameras": list(provenance.get("source_cameras", [])),
        "source_streams": list(provenance.get("source_streams", [])),
        "source_observation_count": provenance.get(
            "source_observation_count",
            result.get(
                "source_observation_count", len(provenance.get("source_cameras", []))
            ),
        ),
        "vehicle_count_semantics": result.get("vehicle_count_semantics", "unknown"),
        "raw_counts": result["raw_counts"],
        "volume_per_hour": result["volume_per_hour"],
        "vkt_km_h": result["vkt_km_h"],
        "pollutant_totals_g_h": result["emissions"]["totals_g_h"],
        "category_pollutant_breakdown_g_h": result["emissions"].get(
            "by_category_g_h", result["emissions"].get("by_category", {})
        ),
        "ahp_metadata": {
            "data_source": result.get("data_source"),
            "source_mode": result.get("source_mode", result.get("data_source")),
            "calculation_mode": result.get("calculation_mode"),
            "observed_at": result.get("observed_at"),
            "calculation_metadata": result.get("calculation_metadata", {}),
        },
    }

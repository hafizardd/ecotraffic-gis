"""Stored emissions: camera windows, segment observations and the segment ledger."""

import threading
import uuid
from collections.abc import Callable, Generator, Iterable
from contextlib import AbstractContextManager, contextmanager
from datetime import datetime
from typing import Any

from sqlalchemy import Float, case, cast, func, select, text
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import Session

from app.core.database import get_sync_db, get_sync_engine
from app.emissions.domain.camera_aggregation import AggregatedEmission
from app.emissions.domain.segment_observation import SegmentTrafficObservation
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


class EmissionRepository:
    def __init__(self, db: AsyncSession) -> None:
        self.db = db

    async def latest_by_camera(
        self, camera_ids: list[uuid.UUID]
    ) -> dict[uuid.UUID, Emission]:
        if not camera_ids:
            return {}
        result = await self.db.execute(
            select(Emission)
            .where(Emission.camera_id.in_(camera_ids))
            .order_by(Emission.camera_id, Emission.timestamp.desc())
            .distinct(Emission.camera_id)
        )
        return {emission.camera_id: emission for emission in result.scalars().all()}

    async def list_camera_history(
        self, camera_id: uuid.UUID, limit: int
    ) -> list[Emission | EmissionAggregate]:
        # Read aggregated windows plus existing legacy rows. New worker output is
        # aggregate-only, while rows created before this migration remain visible.
        aggregate_result = await self.db.execute(
            select(EmissionAggregate)
            .where(EmissionAggregate.camera_id == camera_id)
            .order_by(EmissionAggregate.period_end.desc())
            .limit(limit)
        )
        legacy_result = await self.db.execute(
            select(Emission)
            .where(Emission.camera_id == camera_id)
            .order_by(Emission.timestamp.desc())
            .limit(limit)
        )
        return [*aggregate_result.scalars().all(), *legacy_result.scalars().all()]

    async def latest_aggregate(self, camera_id: uuid.UUID) -> EmissionAggregate | None:
        result = await self.db.execute(
            select(EmissionAggregate)
            .where(EmissionAggregate.camera_id == camera_id)
            .order_by(EmissionAggregate.period_end.desc())
            .limit(1)
        )
        return result.scalar_one_or_none()

    async def latest_observed_facts(self) -> dict[str, SegmentEmission]:
        """Newest non-SYNTHETIC fact per road segment that has one."""
        statement = (
            select(RoadSegment.road_segment_id, SegmentEmission)
            .join(SegmentEmission, SegmentEmission.road_segment_id == RoadSegment.id)
            .where(source_mode_expression().notin_(["SYNTHETIC"]))
            .distinct(RoadSegment.road_segment_id)
            .order_by(
                RoadSegment.road_segment_id,
                SegmentEmission.period_end.desc(),
                SegmentEmission.calculation_version.desc(),
                SegmentEmission.calculated_at.desc(),
            )
        )
        return {
            segment_id: emission
            for segment_id, emission in (await self.db.execute(statement)).all()
        }

    async def list_segment_history(
        self,
        segment_id: str | None,
        start: datetime | None,
        end: datetime | None,
    ) -> list[tuple[str, SegmentEmission]]:
        stmt = (
            select(RoadSegment.road_segment_id, SegmentEmission)
            .join(SegmentEmission, SegmentEmission.road_segment_id == RoadSegment.id)
            .order_by(SegmentEmission.period_end)
        )
        if segment_id:
            stmt = stmt.where(RoadSegment.road_segment_id == segment_id)
        if start:
            stmt = stmt.where(SegmentEmission.period_end >= start)
        if end:
            stmt = stmt.where(SegmentEmission.period_end <= end)
        rows = (await self.db.execute(stmt)).all()
        return [(road_segment_id, emission) for road_segment_id, emission in rows]

    async def list_observations(self) -> list[SegmentTrafficObservationRecord]:
        result = await self.db.execute(select(SegmentTrafficObservationRecord))
        return list(result.scalars().all())

    async def list_segment_emissions(self) -> list[SegmentEmission]:
        result = await self.db.execute(select(SegmentEmission))
        return list(result.scalars().all())


class SyncEmissionRepository:
    def __init__(
        self,
        session_factory: Callable[[], AbstractContextManager[Session]] = get_sync_db,
    ) -> None:
        self.session_factory = session_factory

    def save_aggregates(self, aggregates: Iterable[AggregatedEmission]) -> int:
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
        with self.session_factory() as db:
            db.execute(statement)
        return len(rows)

    def save_observation(
        self, observation: SegmentTrafficObservation, camera_database_id: str
    ) -> None:
        with self.session_factory() as db:
            segment = db.execute(
                select(RoadSegment).where(
                    RoadSegment.road_segment_id == observation.road_segment_id
                )
            ).scalar_one()
            db.add(
                SegmentTrafficObservationRecord(
                    **observation_row(
                        observation,
                        road_segment_database_id=segment.id,
                        camera_database_id=camera_database_id,
                    )
                )
            )
            db.flush()

    def last_live_period_start(self, segment_id: uuid.UUID) -> datetime | None:
        with self.session_factory() as db:
            return db.execute(
                select(func.max(SegmentEmission.period_start)).where(
                    SegmentEmission.road_segment_id == segment_id,
                    SegmentEmission.calculation_version == 2,
                    SegmentEmission.ahp_metadata["source_mode"].astext == "LIVE",
                )
            ).scalar_one()

    def first_observation_at(
        self, segment_id: uuid.UUID, since: datetime | None = None
    ) -> datetime | None:
        statement = select(func.min(SegmentTrafficObservationRecord.captured_at)).where(
            SegmentTrafficObservationRecord.road_segment_id == segment_id
        )
        if since:
            statement = statement.where(
                SegmentTrafficObservationRecord.captured_at >= since
            )
        with self.session_factory() as db:
            return db.execute(statement).scalar_one()

    def list_observations(
        self, segment_id: uuid.UUID, start: datetime, end: datetime
    ) -> list[SegmentTrafficObservationRecord]:
        with self.session_factory() as db:
            result = db.execute(
                select(SegmentTrafficObservationRecord).where(
                    SegmentTrafficObservationRecord.road_segment_id == segment_id,
                    SegmentTrafficObservationRecord.captured_at >= start,
                    SegmentTrafficObservationRecord.captured_at < end,
                )
            )
            return list(result.scalars().all())

    def list_segment_emissions(
        self, segment_id: uuid.UUID, start: datetime, end: datetime
    ) -> list[SegmentEmission]:
        with self.session_factory() as db:
            result = db.execute(
                select(SegmentEmission).where(
                    SegmentEmission.road_segment_id == segment_id,
                    SegmentEmission.period_start >= start,
                    SegmentEmission.period_start < end,
                    SegmentEmission.calculation_version == 2,
                )
            )
            return list(result.scalars().all())

    def latest_live(self, segment_id: uuid.UUID) -> SegmentEmission | None:
        with self.session_factory() as db:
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

    def save_segment_emission(self, segment_id: uuid.UUID, result: dict) -> None:
        values = _segment_emission_values(segment_id, result)
        with self.session_factory() as db:
            existing = db.execute(
                select(SegmentEmission).where(
                    SegmentEmission.road_segment_id == segment_id,
                    SegmentEmission.period_start == values["period_start"],
                    SegmentEmission.calculation_version
                    == values["calculation_version"],
                )
            ).scalar_one_or_none()
            if existing is None:
                db.add(SegmentEmission(**values))
            else:
                for key, value in values.items():
                    if key != "road_segment_id":
                        setattr(existing, key, value)

    @contextmanager
    def reconciliation_lock(self) -> Generator[bool]:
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

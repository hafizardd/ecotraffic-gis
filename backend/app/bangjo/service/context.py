"""Assemble the real, evidence-grounded context object Bang Jo narrates.

The system monitors one camera (``atcs_balaikota_timur``) and one road segment
(``SEG-0137`` / Jalan Kenari). Every field is a real query; missing pieces stay
``None`` - nothing is fabricated.
"""

import asyncio
import logging
from datetime import UTC, datetime, timedelta

from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from app.bangjo import repository
from app.bangjo.domain.context import (
    camera_context,
    history_summary,
    hourly_point,
    iso_wib,
    live_now,
    midnight_wib,
    overview_payload,
    segment_context,
    today_counts_from_hourly,
)
from app.bangjo.domain.project_knowledge import build_meta_context
from app.core.config import settings
from app.emissions.service import display_fact
from app.live.domain import FreshnessPolicy
from app.live.repository import reader as live_store
from app.live.repository.reader import LiveStore
from app.segments import repository as segment_repository
from app.segments.domain import SEGMENT_ID

SERIES_WINDOW_HOURS = 24
logger = logging.getLogger(__name__)


async def _run_in_session(factory: async_sessionmaker[AsyncSession], fn):
    async with factory() as session:
        return await fn(session)


async def build(
    db: AsyncSession | None,
    live: LiveStore,
    road_segment_id: str = SEGMENT_ID,
    *,
    session_factory: async_sessionmaker[AsyncSession] | None = None,
) -> dict | None:
    if db is not None or session_factory is None:
        assert db is not None
        return await _build_sequential(db, live, road_segment_id)

    segment = await _run_in_session(
        session_factory, lambda s: segment_repository.get(s, road_segment_id)
    )
    if segment is None:
        return None
    now = datetime.now(UTC)
    midnight = midnight_wib(now).astimezone(UTC)

    # Fan out independent reads concurrently so remote Postgres RTTs overlap
    # instead of stacking 5-6 sequential round-trips before calling Groq.
    display, camera, history, hourly_crossings, live_state = await asyncio.gather(
        _run_in_session(
            session_factory,
            lambda s: display_fact.get(s, road_segment_id, known_segment=segment),
        ),
        _run_in_session(session_factory, repository.tracked_camera),
        _run_in_session(
            session_factory, lambda s: repository.history_means(s, segment.id)
        ),
        _run_in_session(
            session_factory,
            lambda s: repository.hourly_interval_counts_since(s, segment.id, midnight),
        ),
        _live_state(live),
    )
    emission = display.emission if display else None
    segment_db_id = emission.road_segment_id if emission is not None else segment.id
    anchor = (emission.period_end if emission else None) or now
    series_start = anchor - timedelta(hours=SERIES_WINDOW_HOURS - 1)
    if segment_db_id != segment.id:
        history, series = await asyncio.gather(
            _run_in_session(
                session_factory, lambda s: repository.history_means(s, segment_db_id)
            ),
            _run_in_session(
                session_factory,
                lambda s: repository.facts_since(s, segment_db_id, series_start),
            ),
        )
    else:
        series = await _run_in_session(
            session_factory,
            lambda s: repository.facts_since(s, segment_db_id, series_start),
        )
    return {
        "generated_at": iso_wib(now),
        "camera": camera_context(camera, now, FreshnessPolicy.from_settings(settings)),
        "segment": segment_context(segment, display, history_summary(history)),
        "hourly_series": [hourly_point(fact) for fact in series],
        "today": today_counts_from_hourly(hourly_crossings, now),
        "live_now": live_now(live_state),
    }


async def _build_sequential(
    db: AsyncSession, live: LiveStore, road_segment_id: str
) -> dict | None:
    segment = await segment_repository.get(db, road_segment_id)
    if segment is None:
        return None
    now = datetime.now(UTC)
    display = await display_fact.get(db, road_segment_id, known_segment=segment)
    emission = display.emission if display else None
    segment_db_id = emission.road_segment_id if emission is not None else segment.id
    camera = await repository.tracked_camera(db)
    history = await repository.history_means(db, segment_db_id)
    anchor = (emission.period_end if emission else None) or now
    series = await repository.facts_since(
        db, segment_db_id, anchor - timedelta(hours=SERIES_WINDOW_HOURS - 1)
    )
    hourly_crossings = await repository.hourly_interval_counts_since(
        db, segment.id, midnight_wib(now).astimezone(UTC)
    )
    return {
        "generated_at": iso_wib(now),
        "camera": camera_context(camera, now, FreshnessPolicy.from_settings(settings)),
        "segment": segment_context(segment, display, history_summary(history)),
        "hourly_series": [hourly_point(fact) for fact in series],
        "today": today_counts_from_hourly(hourly_crossings, now),
        "live_now": live_now(await _live_state(live)),
    }


async def build_overview(
    db: AsyncSession | None,
    live: LiveStore,
    *,
    session_factory: async_sessionmaker[AsyncSession] | None = None,
) -> dict:
    """Dataset summary for the one monitored camera and segment."""
    context = await build(db, live, SEGMENT_ID, session_factory=session_factory) or {
        "generated_at": iso_wib(datetime.now(UTC)),
        "camera": None,
        "segment": None,
        "hourly_series": [],
    }
    return {**context, "scope": "overview"}


async def build_for_scope(
    db: AsyncSession | None,
    live: LiveStore,
    scope: dict,
    message: str,
    *,
    session_factory: async_sessionmaker[AsyncSession] | None = None,
) -> tuple[dict | None, str | None, dict | None]:
    """Build the prompt context + label for a resolved scope.

    Returns ``(context, label, None)`` on success, or ``(None, None, response)``
    when the monitored segment does not exist (caller returns ``response`` as-is).
    """
    kind = scope["kind"]
    if kind == "overview":
        return (
            overview_payload(
                await build_overview(db, live, session_factory=session_factory)
            ),
            "Ringkasan Simpang Balaikota",
            None,
        )
    if kind == "meta":
        return (
            {
                "generated_at": iso_wib(datetime.now(UTC)),
                **build_meta_context(message),
            },
            "Pengetahuan proyek",
            None,
        )
    context = await build(db, live, SEGMENT_ID, session_factory=session_factory)
    if not context:
        return (
            None,
            None,
            {
                "needs_selection": True,
                "candidates": [],
                "answer": None,
                "context_label": None,
                "detail": "Data segmen tidak ditemukan.",
                "blocked": False,
                "message": None,
            },
        )
    return context, context["segment"]["name"], None


async def _live_state(live: LiveStore) -> dict | None:
    if not settings.track_cams_list:
        return None
    camera_id = settings.track_cams_list[0]
    try:
        return (await live_store.get_camera_states(live, [camera_id])).get(camera_id)
    except Exception:
        logger.warning("bangjo_live_state_unavailable", exc_info=True)
        return None

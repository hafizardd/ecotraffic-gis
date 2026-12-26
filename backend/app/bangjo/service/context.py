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


async def _run_in_session(sessions: async_sessionmaker[AsyncSession], fn):
    async with sessions() as session:
        return await fn(session)


async def build(
    sessions: async_sessionmaker[AsyncSession], live: LiveStore
) -> dict | None:
    segment = await _run_in_session(
        sessions, lambda s: segment_repository.get(s, SEGMENT_ID)
    )
    if segment is None:
        return None
    now = datetime.now(UTC)
    midnight = midnight_wib(now).astimezone(UTC)

    # Each read has its own session, so remote Postgres round trips overlap.
    display, camera, hourly_crossings, live_state = await asyncio.gather(
        _run_in_session(
            sessions,
            lambda s: display_fact.get(s, SEGMENT_ID, known_segment=segment),
        ),
        _run_in_session(sessions, repository.tracked_camera),
        _run_in_session(
            sessions,
            lambda s: repository.hourly_interval_counts_since(s, segment.id, midnight),
        ),
        _live_state(live),
    )
    emission = display.emission if display else None
    segment_db_id = emission.road_segment_id if emission is not None else segment.id
    anchor = (emission.period_end if emission else None) or now
    history, series = await asyncio.gather(
        _run_in_session(sessions, lambda s: repository.history_means(s, segment_db_id)),
        _run_in_session(
            sessions,
            lambda s: repository.hourly_facts(
                s, segment_db_id, _series_start(anchor), anchor
            ),
        ),
    )
    return {
        "generated_at": iso_wib(now),
        "camera": camera_context(camera, now, FreshnessPolicy.from_settings(settings)),
        "segment": segment_context(segment, display, history_summary(history)),
        "hourly_series": [hourly_point(row) for row in series],
        "today": today_counts_from_hourly(hourly_crossings, now),
        "live_now": live_now(live_state),
    }


def _series_start(anchor: datetime) -> datetime:
    """Start on a full hour, so the first hourly mean is not cut short."""
    hour = anchor.replace(minute=0, second=0, microsecond=0)
    return hour - timedelta(hours=SERIES_WINDOW_HOURS - 1)


async def build_overview(
    sessions: async_sessionmaker[AsyncSession], live: LiveStore
) -> dict:
    """Dataset summary for the one monitored camera and segment."""
    context = await build(sessions, live) or {
        "generated_at": iso_wib(datetime.now(UTC)),
        "camera": None,
        "segment": None,
        "hourly_series": [],
    }
    return {**context, "scope": "overview"}


async def build_for_scope(
    sessions: async_sessionmaker[AsyncSession],
    live: LiveStore,
    scope: dict,
    message: str,
) -> tuple[dict | None, str | None, dict | None]:
    """Build the prompt context + label for a resolved scope.

    Returns ``(context, label, None)`` on success, or ``(None, None, response)``
    when the monitored segment does not exist (caller returns ``response`` as-is).
    """
    kind = scope["kind"]
    if kind == "overview":
        return (
            overview_payload(await build_overview(sessions, live)),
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
    context = await build(sessions, live)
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

"""Assemble the real, evidence-grounded context object Bang Jo narrates.

The system monitors one camera (``atcs_balaikota_timur``) and one road segment
(``SEG-0137`` / Jalan Kenari). Every field is a real query; missing pieces stay
``None`` - nothing is fabricated.
"""

import logging
from datetime import UTC, datetime, timedelta

from app.bangjo.domain.context import (
    camera_context,
    history_summary,
    hourly_point,
    live_now,
    midnight_wib,
    overview_payload,
    segment_context,
    today_counts,
)
from app.bangjo.domain.project_knowledge import build_meta_context
from app.bangjo.repository import BangJoRepository
from app.core.config import settings
from app.emissions.service.display_fact import DisplayFactService
from app.live.domain import FreshnessPolicy
from app.live.repository.reader import LiveRepository
from app.segments.domain import SEGMENT_ID
from app.segments.repository import SegmentRepository

SERIES_WINDOW_HOURS = 24
logger = logging.getLogger(__name__)


class ContextService:
    def __init__(
        self,
        repository: BangJoRepository,
        segments: SegmentRepository,
        facts: DisplayFactService,
        live: LiveRepository,
    ) -> None:
        self.repository = repository
        self.segments = segments
        self.facts = facts
        self.live = live

    async def build(self, road_segment_id: str = SEGMENT_ID) -> dict | None:
        segment = await self.segments.get(road_segment_id)
        if segment is None:
            return None
        now = datetime.now(UTC)
        display = await self.facts.get(road_segment_id)
        emission = display.emission if display else None
        segment_db_id = emission.road_segment_id if emission is not None else segment.id
        camera = await self.repository.tracked_camera()
        history = await self.repository.history_means(segment_db_id)
        anchor = (emission.period_end if emission else None) or datetime.now(UTC)
        series = await self.repository.facts_since(
            segment_db_id, anchor - timedelta(hours=SERIES_WINDOW_HOURS - 1)
        )
        crossings = await self.repository.interval_counts_since(
            segment.id, midnight_wib(now).astimezone(UTC)
        )
        return {
            "generated_at": now.isoformat(),
            "camera": camera_context(
                camera, now, FreshnessPolicy.from_settings(settings)
            ),
            "segment": segment_context(segment, display, history_summary(history)),
            "hourly_series": [hourly_point(fact) for fact in series],
            "today": today_counts([tuple(row) for row in crossings], now),
            "live_now": live_now(await self._live_state()),
        }

    async def build_overview(self) -> dict:
        """Dataset summary for the one monitored camera and segment."""
        context = await self.build(SEGMENT_ID) or {
            "generated_at": datetime.now(UTC).isoformat(),
            "camera": None,
            "segment": None,
            "hourly_series": [],
        }
        return {**context, "scope": "overview"}

    async def build_for_scope(
        self, scope: dict, message: str
    ) -> tuple[dict | None, str | None, dict | None]:
        """Build the prompt context + label for a resolved scope.

        Returns ``(context, label, None)`` on success, or ``(None, None, response)``
        when the monitored segment does not exist (caller returns ``response`` as-is).
        """
        kind = scope["kind"]
        if kind == "overview":
            return (
                overview_payload(await self.build_overview()),
                "Ringkasan Simpang Balaikota",
                None,
            )
        if kind == "meta":
            return (
                {
                    "generated_at": datetime.now(UTC).isoformat(),
                    **build_meta_context(message),
                },
                "Pengetahuan proyek",
                None,
            )
        context = await self.build(SEGMENT_ID)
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

    async def _live_state(self) -> dict | None:
        if not settings.track_cams_list:
            return None
        camera_id = settings.track_cams_list[0]
        try:
            return (await self.live.get_camera_states([camera_id])).get(camera_id)
        except Exception:
            logger.warning("bangjo_live_state_unavailable", exc_info=True)
            return None

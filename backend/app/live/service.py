import logging
from datetime import UTC, datetime

from sqlalchemy.ext.asyncio import AsyncSession

from app.cameras import repository as camera_repository
from app.core.config import settings
from app.emissions import repository as emission_repository
from app.emissions.domain.gwp import calculate_co2eq
from app.emissions.model import Emission
from app.live.domain import FreshnessPolicy, add_freshness
from app.live.repository import reader as live_store
from app.live.repository.reader import LiveStore
from app.segments import repository as segment_repository

logger = logging.getLogger(__name__)


async def initial_state(db: AsyncSession, live: LiveStore) -> list[dict]:
    """Latest state of the monitored camera, then of its road segments.

    A camera without live state falls back to its newest stored emission.
    """
    cameras = await camera_repository.list_active_tracked(db)
    cached, segment_states = await _live_states(
        db, live, [camera.camera_id for camera in cameras]
    )
    missing = [camera.id for camera in cameras if camera.camera_id not in cached]
    fallback = await emission_repository.latest_by_camera(db, missing)
    now = datetime.now(UTC)
    return [
        *(
            cached[camera.camera_id]
            if camera.camera_id in cached
            else _legacy_emission_payload(camera.camera_id, fallback[camera.id], now)
            for camera in cameras
            if camera.camera_id in cached or camera.id in fallback
        ),
        *(
            {
                "type": "segment_update",
                "segment_id": segment_id,
                "data": state,
            }
            for segment_id, state in segment_states.items()
        ),
    ]


async def _live_states(
    db: AsyncSession, live: LiveStore, camera_ids: list[str]
) -> tuple[dict[str, dict], dict[str, dict]]:
    cached: dict[str, dict] = {}
    try:
        cached = await live_store.get_camera_states(live, camera_ids)
        return cached, await live_store.get_segment_states(
            live, await segment_repository.list_road_segment_ids(db)
        )
    except Exception:
        logger.warning("redis_initial_state_unavailable", exc_info=True)
        return cached, {}


def _legacy_emission_payload(camera_id: str, emission: Emission, now: datetime) -> dict:
    co2eq_g_min = calculate_co2eq(
        emission.total_co2_g_per_min,
        emission.total_ch4_g_per_min,
        emission.total_n2o_g_per_min,
    )
    co2eq_kg_hr = calculate_co2eq(
        emission.total_co2_kg_per_hr,
        emission.total_ch4_kg_per_hr,
        emission.total_n2o_kg_per_hr,
    )
    payload = {
        "type": "emission_update",
        "camera_id": camera_id,
        "timestamp": emission.timestamp.strftime("%Y-%m-%dT%H:%M:%SZ"),
        "car": emission.car,
        "motorcycle": emission.motorcycle,
        "bus": emission.bus,
        "truck": emission.truck,
        "total_tsp_g_per_min": emission.total_tsp_g_per_min,
        "total_tsp_kg_per_hr": emission.total_tsp_kg_per_hr,
        "total_nox_g_per_min": emission.total_nox_g_per_min,
        "total_nox_kg_per_hr": emission.total_nox_kg_per_hr,
        "total_so2_g_per_min": emission.total_so2_g_per_min,
        "total_so2_kg_per_hr": emission.total_so2_kg_per_hr,
        "total_hc_g_per_min": emission.total_hc_g_per_min,
        "total_hc_kg_per_hr": emission.total_hc_kg_per_hr,
        "total_co_g_per_min": emission.total_co_g_per_min,
        "total_co_kg_per_hr": emission.total_co_kg_per_hr,
        "total_co2_g_per_min": emission.total_co2_g_per_min,
        "total_co2_kg_per_hr": emission.total_co2_kg_per_hr,
        "total_ch4_g_per_min": emission.total_ch4_g_per_min,
        "total_ch4_kg_per_hr": emission.total_ch4_kg_per_hr,
        "total_n2o_g_per_min": emission.total_n2o_g_per_min,
        "total_n2o_kg_per_hr": emission.total_n2o_kg_per_hr,
        "total_co2eq_g_per_min": round(co2eq_g_min, 2)
        if co2eq_g_min is not None
        else None,
        "total_co2eq_kg_per_hr": round(co2eq_kg_hr, 4)
        if co2eq_kg_hr is not None
        else None,
        "cycle_duration_s": emission.cycle_duration_s,
    }
    return add_freshness(
        payload,
        observed_at=emission.timestamp,
        now=now,
        policy=FreshnessPolicy.from_settings(settings),
    )

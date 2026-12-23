import logging
from datetime import UTC, datetime

from app.cameras.repository import CameraRepository
from app.core.config import settings
from app.emissions.model import Emission
from app.emissions.repository import EmissionRepository
from app.live.domain import FreshnessPolicy, add_freshness
from app.live.repository.reader import LiveRepository
from app.segments.repository import SegmentRepository

logger = logging.getLogger(__name__)


class LiveService:
    def __init__(
        self,
        live: LiveRepository,
        cameras: CameraRepository,
        segments: SegmentRepository,
        emissions: EmissionRepository,
    ) -> None:
        self.live = live
        self.cameras = cameras
        self.segments = segments
        self.emissions = emissions

    async def initial_state(self) -> list[dict]:
        """Latest state of the monitored camera, then of its road segments.

        A camera without live state falls back to its newest stored emission.
        """
        cameras = await self.cameras.list_active_tracked()
        cached: dict[str, dict] = {}
        segment_states: dict[str, dict] = {}
        try:
            cached = await self.live.get_camera_states(
                [camera.camera_id for camera in cameras]
            )
            segment_states = await self.live.get_segment_states(
                await self.segments.list_road_segment_ids()
            )
        except Exception:
            logger.warning("redis_initial_state_unavailable", exc_info=True)

        missing = [camera.id for camera in cameras if camera.camera_id not in cached]
        fallback = await self.emissions.latest_by_camera(missing)

        payloads = []
        for camera in cameras:
            payload = cached.get(camera.camera_id)
            if payload is None:
                emission = fallback.get(camera.id)
                if emission is None:
                    continue
                payload = _legacy_emission_payload(camera.camera_id, emission)
            payloads.append(payload)
        for segment_id, state in segment_states.items():
            payloads.append(
                {
                    **state,
                    "type": "segment_update",
                    "segment_id": segment_id,
                    "data": state,
                }
            )
        return payloads


def _legacy_emission_payload(camera_id: str, emission: Emission) -> dict:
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
        "cycle_duration_s": emission.cycle_duration_s,
    }
    return add_freshness(
        payload,
        observed_at=emission.timestamp,
        now=datetime.now(UTC),
        policy=FreshnessPolicy.from_settings(settings),
    )

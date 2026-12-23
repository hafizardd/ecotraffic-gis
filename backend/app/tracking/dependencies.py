from functools import cache

from app.cameras.domain import CameraSource
from app.cameras.repository import SyncCameraRepository
from app.core.config import settings
from app.emissions.dependencies import get_reconciliation_service
from app.emissions.repository import SyncEmissionRepository
from app.live.dependencies import get_live_writer
from app.segments.repository import SyncSegmentRepository
from app.tracking.client.detector import VehicleDetector
from app.tracking.service.camera import CameraTrackingService
from app.tracking.service.flow import FlowService


def get_camera_repository() -> SyncCameraRepository:
    return SyncCameraRepository()


@cache
def get_flow_service() -> FlowService:
    return FlowService(
        SyncSegmentRepository(), SyncEmissionRepository(), get_reconciliation_service
    )


def get_camera_tracking_service(camera: CameraSource) -> CameraTrackingService:
    detector = VehicleDetector(
        model_path=settings.YOLO_MODEL_PATH,
        confidence_threshold=settings.CONFIDENCE_THRESHOLD,
        device=settings.YOLO_DEVICE,
        image_size=settings.YOLO_IMAGE_SIZE,
        camera_id=camera.camera_id,
    )
    return CameraTrackingService(
        camera,
        detector,
        get_live_writer(),
        SyncEmissionRepository(),
        get_flow_service(),
    )

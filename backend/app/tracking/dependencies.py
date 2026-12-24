from app.cameras.domain import CameraSource
from app.core.config import settings
from app.core.database import get_sync_db, get_sync_read_db
from app.live.dependencies import get_live_publisher
from app.tracking.client.detector import load_detector
from app.tracking.service.camera import BackgroundDbWriter, Tracker


def get_tracker(camera: CameraSource) -> Tracker:
    detector = load_detector(
        model_path=settings.YOLO_MODEL_PATH,
        confidence_threshold=settings.CONFIDENCE_THRESHOLD,
        device=settings.YOLO_DEVICE,
        image_size=settings.YOLO_IMAGE_SIZE,
        fps=settings.TRACK_FPS,
        camera_id=camera.camera_id,
    )
    return Tracker(
        camera,
        detector,
        get_live_publisher(),
        get_sync_db,
        open_read_db=get_sync_read_db,
        db_writer=BackgroundDbWriter(),
    )

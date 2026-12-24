import logging
import os
from collections.abc import Callable, Iterator, Mapping
from dataclasses import dataclass
from types import SimpleNamespace
from typing import Any

import cv2
import numpy as np

from app.emissions.domain.tier2_factors import VEHICLE_CATEGORIES
from app.tracking.client.inference import Network, load_network, prepare, to_frame
from app.tracking.domain.rois import FILL, crop_box, resolve, to_polygon_for_camera

logger = logging.getLogger(__name__)

TRAINED_VEHICLE_CLASSES = ("bus", "car", "motorcycle", "truck")

# OpenCV uses BGR; these colors keep each vehicle class distinct from the green ROI.
BOX_COLORS = {
    "car": (248, 189, 56),  # sky
    "motorcycle": (11, 158, 245),  # amber
    "bus": (250, 143, 167),  # violet
    "truck": (133, 113, 251),  # rose
}

DEFAULT_YOLO_CATEGORY_MAPPING = {
    "motorcycle": "motorcycle",
    "car": "car",
    "bus": "bus",
    "truck": "truck",
}

_NMS_IOU = 0.7

DEFAULT_MODEL_PATH = os.path.abspath(
    os.path.join(os.path.dirname(__file__), "..", "..", "..", "yolo", "best100.pt")
)


def resolve_model_path(model_path: str) -> str:
    """Keep a stale env path from blocking startup after weight cleanup."""
    if os.path.exists(model_path):
        return model_path
    fallback = os.path.join(os.path.dirname(model_path), "best30.pt")
    if os.path.exists(fallback):
        logger.warning(
            "yolo_model_path_missing_using_fallback",
            extra={"model_path": model_path, "fallback": fallback},
        )
        return fallback
    return model_path


def _load_yolo_model(model_path: str) -> Any:
    """Import the heavy runtime only in the process that owns the model."""
    try:
        import torch

        num_threads = int(os.getenv("TORCH_NUM_THREADS", "2"))
        if num_threads > 0:
            torch.set_num_threads(num_threads)
    except Exception:
        pass

    from ultralytics import YOLO

    return YOLO(model_path)


@dataclass(frozen=True, slots=True)
class Detector:
    """A loaded model and how to read its boxes.

    ``tracker`` remembers vehicles between ``track`` calls, so use one per camera.
    """

    network: Network
    tracker: Any
    vehicle_classes: Mapping[int, str]
    category_mapping: Mapping[str, str]
    confidence_threshold: float
    image_size: int
    camera_id: str | None


@dataclass(frozen=True, slots=True)
class _Detection:
    box: Any
    category: str
    confidence: float
    coords: tuple[int, int, int, int] | None
    inside: bool


def load_detector(
    model_path: str = DEFAULT_MODEL_PATH,
    confidence_threshold: float = 0.25,
    device: str | None = None,
    image_size: int = 416,
    fps: float = 6.0,
    category_mapping: Mapping[str, str] = DEFAULT_YOLO_CATEGORY_MAPPING,
    model_factory: Callable[[str], Any] = _load_yolo_model,
    network_factory: Callable[[Any, str | None, int], Network] = load_network,
    camera_id: str | None = None,
) -> Detector:
    model_path = resolve_model_path(str(model_path))
    normalized_device = "" if device is None else str(device).strip()
    device = None if normalized_device.lower() in ("", "auto") else normalized_device
    logger.info(
        "yolo_model_loading",
        extra={
            "model_path": model_path,
            "device": device or "auto",
            "confidence_threshold": confidence_threshold,
            "image_size": image_size,
        },
    )
    from app.tracking.client.vehicle_tracker import VehicleTracker

    model = model_factory(model_path)
    image_size = max(32, round(image_size / 32) * 32)  # YOLO's stride
    detector = Detector(
        network=network_factory(model, device, image_size),
        tracker=VehicleTracker(fps),
        vehicle_classes=_vehicle_classes(model, category_mapping),
        category_mapping=category_mapping,
        confidence_threshold=float(confidence_threshold),
        image_size=image_size,
        camera_id=camera_id,
    )
    logger.info(
        "yolo_model_loaded",
        extra={"model_path": model_path, "device": device or "auto"},
    )
    return detector


def detect(detector: Detector, frame: np.ndarray) -> tuple[dict[str, int], np.ndarray]:
    """
    Run vehicle detection on a single BGR frame (OpenCV format).

    Args:
        frame: np.ndarray - BGR image from cv2.imread or VideoCapture.

    Returns:
        counts: dict - {"car": int, "motorcycle": int, "bus": int, "truck": int}
        annotated_frame: np.ndarray - copy of frame with bounding boxes drawn.

    Raises:
        ValueError: if frame is None or empty.
    """
    if frame is None or frame.size == 0:
        raise ValueError("Input frame is empty or None")
    result = _infer(detector, frame, detector.confidence_threshold)
    return (
        count_vehicles(detector, frame, result, detector.camera_id),
        annotate(detector, frame, result),
    )


def count_vehicles(
    detector: Detector, frame: np.ndarray, result: Any, camera_id: str | None
) -> dict[str, int]:
    """Count detected vehicles for one camera's ROI (whole frame if none)."""
    detections = list(_detections(detector, result, _roi_polygon(camera_id, frame)))
    return {
        category: sum(d.inside and d.category == category for d in detections)
        for category in VEHICLE_CATEGORIES
    }


def track(detector: Detector, frame: np.ndarray) -> Any:
    """Run ByteTrack on the next frame; IDs survive across calls."""
    from ultralytics.engine.results import Boxes

    from app.tracking.client.vehicle_tracker import MIN_CONFIDENCE

    boxes = _infer(detector, frame, MIN_CONFIDENCE).boxes
    # x1, y1, x2, y2, id, confidence, class, index of the detection
    tracked = detector.tracker.update(boxes, frame).reshape(-1, 8)
    return SimpleNamespace(boxes=Boxes(tracked[:, :7], frame.shape[:2]))


def parse_tracks(detector: Detector, frame: np.ndarray, result: Any) -> list[dict]:
    roi_poly = _roi_polygon(detector.camera_id, frame)
    tracks = (
        _track_payload(detector, frame, box, roi_poly)
        for box in getattr(result, "boxes", None) or ()
    )
    return [track for track in tracks if track is not None]


def annotate(
    detector: Detector,
    frame: np.ndarray,
    result: Any,
    *,
    roi_poly: np.ndarray | None = None,
    use_cached_roi: bool = False,
    max_width: int | None = None,
) -> np.ndarray:
    """Filled ROI + dimmed outside boxes, IDs on labels.

    ``max_width`` shrinks the frame before drawing, which is far cheaper than after.
    """
    if not use_cached_roi:
        roi_poly = _roi_polygon(detector.camera_id, frame)
    canvas = frame if max_width is None else shrink(frame, max_width)
    annotated_frame = frame.copy() if canvas is frame else canvas
    scale = canvas.shape[1] / frame.shape[1]
    thickness = max(1, round(2 * scale))
    if roi_poly is not None:
        _draw_roi(
            annotated_frame, np.rint(roi_poly * scale).astype(np.int32), thickness
        )
    detections = list(_detections(detector, result, roi_poly))
    dimmed = [d for d in detections if d.coords is not None and not d.inside]
    if dimmed:
        # Draw all dimmed boxes onto one shared overlay instead of copying the
        # full-resolution frame once per out-of-ROI vehicle.
        overlay = annotated_frame.copy()
        for detection in dimmed:
            assert detection.coords is not None
            x1, y1, x2, y2 = _scaled(detection.coords, scale)
            cv2.rectangle(overlay, (x1, y1), (x2, y2), (128, 128, 128), thickness)
        cv2.addWeighted(overlay, 0.35, annotated_frame, 0.65, 0, annotated_frame)
    for detection in detections:
        if detection.coords is not None:
            _draw_box(
                annotated_frame,
                detection.box,
                detection.category,
                detection.confidence,
                dimmed=not detection.inside,
                track_id=_box_track_id(detection.box),
                coords=_scaled(detection.coords, scale),
                blend_dimmed=False,
                scale=scale,
            )
    return annotated_frame


def shrink(frame: np.ndarray, max_width: int) -> np.ndarray:
    """Fit a frame to ``max_width`` for streaming; never enlarges it."""
    h, w = frame.shape[:2]
    if w <= max_width:
        return frame
    size = (max_width, round(h * max_width / w))
    return cv2.resize(frame, size, interpolation=cv2.INTER_AREA)


def _infer(detector: Detector, frame: np.ndarray, confidence: float) -> Any:
    from ultralytics.engine.results import Boxes

    h, w = frame.shape[:2]
    crop = crop_box(w, h, detector.camera_id)
    detections = detector.network(
        prepare(frame, crop, detector.image_size), confidence, _NMS_IOU
    )
    boxes = to_frame(detections, crop, detector.image_size)
    return SimpleNamespace(boxes=Boxes(boxes, frame.shape[:2]))


def _vehicle_classes(model: Any, category_mapping: Mapping[str, str]) -> dict[int, str]:
    names = getattr(model, "names", None)
    if isinstance(names, dict):
        names = [names[key] for key in sorted(names)]
    if not isinstance(names, (list, tuple)):
        names = TRAINED_VEHICLE_CLASSES
    normalized = [str(name).strip().lower() for name in names]
    return {
        index: name for index, name in enumerate(normalized) if name in category_mapping
    }


def _roi_polygon(camera_id: str | None, frame: np.ndarray) -> np.ndarray | None:
    if resolve(camera_id) is None:
        return None
    h, w = frame.shape[:2]
    return np.array(to_polygon_for_camera(w, h, camera_id), dtype=np.int32)


def _box_center_inside(poly, x1: int, y1: int, x2: int, y2: int) -> bool:
    cx, cy = (x1 + x2) / 2, (y1 + y2) / 2
    return bool(cv2.pointPolygonTest(poly, (float(cx), float(cy)), False) >= 0)


def _detections(detector: Detector, result: Any, roi_poly) -> Iterator[_Detection]:
    for box in result.boxes:
        cls_id = int(box.cls[0])
        confidence = float(box.conf[0])
        if cls_id not in detector.vehicle_classes or not _is_confident(
            detector, box, confidence
        ):
            continue
        category = detector.category_mapping[detector.vehicle_classes[cls_id]]
        coords = _box_xyxy(box)
        logger.debug("Detected %s with confidence %.2f", category, confidence)
        yield _Detection(
            box=box,
            category=category,
            confidence=confidence,
            coords=coords,
            inside=roi_poly is None
            or coords is None
            or _box_center_inside(roi_poly, *coords),
        )


def _track_payload(
    detector: Detector, frame: np.ndarray, box: Any, roi_poly
) -> dict | None:
    try:
        cls_id = int(box.cls[0])
        conf = float(box.conf[0])
    except (TypeError, IndexError, ValueError):
        return None
    if cls_id not in detector.vehicle_classes or not _is_confident(detector, box, conf):
        return None
    h, w = frame.shape[:2]
    x1, y1, x2, y2 = map(float, box.xyxy[0])
    return {
        "id": _box_track_id(box),
        "cls": detector.vehicle_classes[cls_id],
        "conf": round(conf, 3),
        "x1": round(x1 / w, 4),
        "y1": round(y1 / h, 4),
        "x2": round(x2 / w, 4),
        "y2": round(y2 / h, 4),
        "inside_roi": roi_poly is None
        or _box_center_inside(roi_poly, int(x1), int(y1), int(x2), int(y2)),
    }


def _is_confident(detector: Detector, box: Any, confidence: float) -> bool:
    """A box that continues a track is trusted even when it is faint."""
    return confidence >= detector.confidence_threshold or _box_track_id(box) is not None


def _box_xyxy(box) -> tuple[int, int, int, int] | None:
    try:
        x1, y1, x2, y2 = map(int, box.xyxy[0])
    except (AttributeError, TypeError, IndexError, ValueError):
        return None
    return (x1, y1, x2, y2)


def _box_track_id(box) -> int | None:
    track = getattr(box, "id", None)
    if track is None:
        return None
    try:
        return int(track[0])
    except (TypeError, IndexError, ValueError):
        return None


def _scaled(
    coords: tuple[int, int, int, int], scale: float
) -> tuple[int, int, int, int]:
    x1, y1, x2, y2 = coords
    return round(x1 * scale), round(y1 * scale), round(x2 * scale), round(y2 * scale)


def _draw_roi(frame: np.ndarray, roi_poly, thickness: int) -> None:
    """Fill ROI polygon with FILL alpha + green border, in-place."""
    overlay = frame.copy()
    cv2.fillPoly(overlay, [roi_poly], (0, 255, 0))
    alpha = FILL[3] / 255.0
    cv2.addWeighted(overlay, alpha, frame, 1 - alpha, 0, frame)
    cv2.polylines(frame, [roi_poly], True, (0, 255, 0), thickness)


def _draw_box(
    frame: np.ndarray,
    box,
    label: str,
    conf: float,
    *,
    dimmed: bool = False,
    track_id: int | None = None,
    coords: tuple[int, int, int, int] | None = None,
    blend_dimmed: bool = True,
    scale: float = 1.0,
) -> None:
    """Draw a bounding box + label onto the frame in-place."""
    x1, y1, x2, y2 = coords if coords is not None else map(int, box.xyxy[0])
    color = BOX_COLORS.get(label, (255, 255, 255)) if not dimmed else (128, 128, 128)
    thickness = max(1, round(2 * scale))
    text = f"{label} {conf:.2f}"
    if track_id is not None:
        text = f"#{track_id} {text}"

    if dimmed and blend_dimmed:
        overlay = frame.copy()
        cv2.rectangle(overlay, (x1, y1), (x2, y2), color, thickness)
        cv2.addWeighted(overlay, 0.35, frame, 0.65, 0, frame)
    elif not dimmed:
        cv2.rectangle(frame, (x1, y1), (x2, y2), color, thickness)
    cv2.putText(
        frame,
        text,
        (x1, y1 - round(10 * scale)),
        cv2.FONT_HERSHEY_SIMPLEX,
        0.6 * scale,
        color,
        2,  # Not scaled: thinner strokes make small labels unreadable.
    )

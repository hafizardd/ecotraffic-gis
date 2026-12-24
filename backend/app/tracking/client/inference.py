"""Run YOLO on the monitored part of a frame, prepared like its training images."""

import logging
import threading
from collections.abc import Callable
from typing import Any

import cv2
import numpy as np

from app.core.config import settings

logger = logging.getLogger(__name__)

# Takes a prepared BGR image, a confidence and an IoU threshold; returns one
# (x1, y1, x2, y2, confidence, class) row per detection, in that image's pixels.
Network = Callable[[np.ndarray, float, float], np.ndarray]

_thread_local = threading.local()


def _clahe():
    instance = getattr(_thread_local, "clahe", None)
    if instance is None:
        instance = cv2.createCLAHE(clipLimit=2.0, tileGridSize=(8, 8))
        _thread_local.clahe = instance
    return instance


def prepare(
    frame: np.ndarray, crop: tuple[int, int, int, int], size: int
) -> np.ndarray:
    """Crop, stretch to a square and equalize, as the training dataset was.

    The export stretched frames to a square and applied adaptive equalization.
    Letterboxed raw frames cost the model a third of the vehicles.
    """
    x1, y1, x2, y2 = crop
    image = cv2.resize(frame[y1:y2, x1:x2], (size, size), interpolation=cv2.INTER_AREA)
    lab = cv2.cvtColor(image, cv2.COLOR_BGR2LAB)
    lab[..., 0] = _clahe().apply(lab[..., 0])
    return cv2.cvtColor(lab, cv2.COLOR_LAB2BGR)


def to_frame(
    detections: np.ndarray, crop: tuple[int, int, int, int], size: int
) -> np.ndarray:
    """Move boxes from the prepared image back to frame pixels."""
    x1, y1, x2, y2 = crop
    scale = np.array([x2 - x1, y2 - y1, x2 - x1, y2 - y1], np.float32) / size
    moved = detections.astype(np.float32, copy=True)
    moved[:, :4] = moved[:, :4] * scale + np.array([x1, y1, x1, y1], np.float32)
    return moved


def load_network(model: Any, device: str | None, size: int) -> Network:
    """OpenVINO on CPU (about twice as fast as PyTorch), PyTorch everywhere else."""
    import torch

    on_cpu = device == "cpu" or (device is None and not torch.cuda.is_available())
    if on_cpu:
        try:
            network = _openvino_network(model, size)
            logger.info("yolo_backend", extra={"backend": "openvino"})
            return network
        except Exception:
            logger.warning("yolo_openvino_unavailable_using_torch", exc_info=True)
    return _torch_network(model, device, size)


def _torch_network(model: Any, device: str | None, size: int) -> Network:
    options = {} if device is None else {"device": device}

    def run(image: np.ndarray, conf: float, iou: float) -> np.ndarray:
        result = model.predict(
            image,
            imgsz=size,
            conf=conf,
            iou=iou,
            agnostic_nms=True,
            verbose=False,
            **options,
        )[0]
        return result.boxes.data.cpu().numpy()

    return run


def _openvino_network(model: Any, size: int) -> Network:
    import openvino
    import torch
    from ultralytics.utils.nms import non_max_suppression

    module = model.model.float().eval()
    example = torch.zeros(1, 3, size, size)
    # Outside export mode the head also returns a dict, which cannot be traced.
    module.model[-1].export = True
    # The first pass caches the anchors; tracing before that fails its own check.
    module(example)
    # Converted in memory at startup, so it can never go stale against the weights.
    converted = openvino.convert_model(module, example_input=example)
    converted.reshape({0: [1, 3, size, size]})
    # Containers see every host core; without a cap the threads fight over the quota.
    compiled = openvino.Core().compile_model(
        converted,
        "CPU",
        {
            "PERFORMANCE_HINT": "LATENCY",
            "INFERENCE_NUM_THREADS": int(settings.TORCH_NUM_THREADS),
        },
    )
    request = compiled.create_infer_request()
    # Only NMS is left for PyTorch; more threads would spin against OpenVINO's.
    torch.set_num_threads(1)
    # Importing ultralytics leaves OpenCV with one thread, which slows the resize.
    cv2.setNumThreads(int(settings.TORCH_NUM_THREADS))
    input_buffer = np.empty((1, 3, size, size), dtype=np.float32)

    def run(image: np.ndarray, conf: float, iou: float) -> np.ndarray:
        np.divide(image[..., ::-1].transpose(2, 0, 1), 255.0, out=input_buffer[0])
        request.infer([input_buffer])
        prediction = torch.from_numpy(request.get_output_tensor(0).data.copy())
        # Class-agnostic: one vehicle seen as both car and truck is still one vehicle.
        return non_max_suppression(prediction, conf, iou, agnostic=True)[0].numpy()

    return run

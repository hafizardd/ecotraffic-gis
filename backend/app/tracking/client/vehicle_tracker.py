"""ByteTrack tuned for a few frames per second."""

from typing import Any

import numpy as np
from ultralytics.trackers.byte_tracker import BYTETracker
from ultralytics.trackers.utils import matching
from ultralytics.utils import IterableSimpleNamespace

# Weakest detection worth passing in: enough to continue a track, never to start one.
MIN_CONFIDENCE = 0.1

# At 5-8 fps a motorcycle moves further than its own length between frames, so plain
# IoU is zero and the track breaks. Growing both boxes by this share of their size on
# every side lets them still overlap.
_MATCH_MARGIN = 0.5
_LOST_SECONDS = 2.0


class VehicleTracker(BYTETracker):
    def __init__(self, fps: float) -> None:
        super().__init__(
            IterableSimpleNamespace(
                track_high_thresh=0.4,
                track_low_thresh=MIN_CONFIDENCE,
                new_track_thresh=0.45,
                track_buffer=max(1, round(_LOST_SECONDS * fps)),
                match_thresh=0.8,
                fuse_score=False,
            )
        )

    def get_dists(self, tracks: list[Any], detections: list[Any]) -> np.ndarray:
        return matching.iou_distance(_grown(tracks), _grown(detections))


def _grown(tracks: list[Any]) -> list[np.ndarray]:
    boxes = [np.asarray(track.xyxy, np.float32) for track in tracks]
    margins = [(box[2:] - box[:2]) * _MATCH_MARGIN for box in boxes]
    return [
        np.concatenate((box[:2] - margin, box[2:] + margin))
        for box, margin in zip(boxes, margins, strict=True)
    ]

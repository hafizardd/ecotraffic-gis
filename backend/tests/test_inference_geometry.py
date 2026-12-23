import numpy as np

from app.tracking.client.detector import shrink
from app.tracking.client.inference import prepare, to_frame
from app.tracking.client.vehicle_tracker import VehicleTracker
from app.tracking.domain.rois import crop_box

CAMERA = "atcs_balaikota_timur"


def test_boxes_return_to_where_they_were_in_the_frame():
    crop = crop_box(1920, 1080, CAMERA)
    x1, y1, x2, y2 = crop
    detections = np.array([[0, 0, 416, 416, 0.9, 1]], np.float32)

    assert prepare(np.zeros((1080, 1920, 3), np.uint8), crop, 416).shape == (
        416,
        416,
        3,
    )
    np.testing.assert_allclose(to_frame(detections, crop, 416)[0, :4], [x1, y1, x2, y2])


def test_unknown_camera_uses_the_whole_frame():
    assert crop_box(1920, 1080, None) == (0, 0, 1920, 1080)


def test_a_vehicle_moving_more_than_its_length_per_frame_keeps_its_id():
    from ultralytics.engine.results import Boxes

    tracker = VehicleTracker(fps=6)
    ids = []
    for step in range(5):
        x = 100 + step * 70  # a 60 px wide motorcycle
        box = np.array([[x, 100, x + 60, 200, 0.8, 2]], np.float32)
        ids.append(tracker.update(Boxes(box, (1080, 1920))).reshape(-1, 8)[:, 4])

    assert [list(i) for i in ids] == [[1.0]] * 5


def test_streamed_frames_are_shrunk_but_never_enlarged():
    assert shrink(np.zeros((1080, 1920, 3), np.uint8), 960).shape == (540, 960, 3)
    assert shrink(np.zeros((360, 640, 3), np.uint8), 960).shape == (360, 640, 3)

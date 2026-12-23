from app.tracking.domain.flow import FlowState, count_exits, occupancy_counts


def _track(track_id, vehicle_type="car", inside=True):
    return {"id": track_id, "cls": vehicle_type, "inside_roi": inside}


def test_occupancy_counts_unique_ids_and_untracked_boxes():
    assert occupancy_counts(
        [
            _track(1),
            _track(1),
            _track(2, "motorcycle"),
            _track(None),
            _track(3, "truck", False),
        ]
    ) == {"car": 2, "motorcycle": 1, "bus": 0, "truck": 0}


def test_flow_counts_roi_exit_once():
    state = FlowState(min_frames=2, exit_frames=2)

    state, exits = count_exits(state, [_track(1)])
    assert exits == {
        "car": 0,
        "motorcycle": 0,
        "bus": 0,
        "truck": 0,
    }
    state, exits = count_exits(state, [_track(1)])
    assert exits == {
        "car": 0,
        "motorcycle": 0,
        "bus": 0,
        "truck": 0,
    }
    state, exits = count_exits(state, [_track(1, inside=False)])
    assert exits == {
        "car": 1,
        "motorcycle": 0,
        "bus": 0,
        "truck": 0,
    }
    state, exits = count_exits(state, [_track(1, inside=False)])
    assert exits == {
        "car": 0,
        "motorcycle": 0,
        "bus": 0,
        "truck": 0,
    }


def test_flow_tolerates_short_missing_tracker_gap():
    state = FlowState(min_frames=1, exit_frames=2)
    state, _ = count_exits(state, [_track(1)])
    state, exits = count_exits(state, [])
    assert exits == {"car": 0, "motorcycle": 0, "bus": 0, "truck": 0}
    state, exits = count_exits(state, [])
    assert exits == {"car": 1, "motorcycle": 0, "bus": 0, "truck": 0}


def _box(x, *, vehicle_type="car", conf=0.9, inside=True):
    return {
        **_track(1, vehicle_type, inside),
        "conf": conf,
        "x1": x,
        "x2": x + 0.1,
        "y1": 0.4,
        "y2": 0.5,
    }


def _exits(state, *frames):
    totals = []
    for frame in frames:
        state, exits = count_exits(state, frame)
        totals.append(exits)
    return {name: sum(e[name] for e in totals) for name in totals[0]}


def test_flow_ignores_vehicles_that_did_not_travel():
    state = FlowState(min_frames=2, exit_frames=1, min_travel=0.1)

    parked = _exits(state, [_box(0.5)], [_box(0.51)], [])
    moving = _exits(state, [_box(0.5)], [_box(0.65)], [])

    assert sum(parked.values()) == 0
    assert moving["car"] == 1


def test_flow_uses_the_class_seen_most_not_the_last_one():
    exits = _exits(
        FlowState(min_frames=2, exit_frames=1),
        [_box(0.3)],
        [_box(0.4)],
        [_box(0.5, vehicle_type="truck", conf=0.4, inside=False)],
    )

    assert exits == {"car": 1, "motorcycle": 0, "bus": 0, "truck": 0}

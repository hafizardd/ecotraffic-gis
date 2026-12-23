from app.tracking.client.detector import resolve_model_path


def test_missing_weight_path_falls_back_to_best30(tmp_path):
    (tmp_path / "best30.pt").write_bytes(b"")

    assert resolve_model_path(str(tmp_path / "best100.pt")) == str(
        tmp_path / "best30.pt"
    )


def test_existing_weight_path_is_kept(tmp_path):
    target = tmp_path / "best100.pt"
    target.write_bytes(b"")

    assert resolve_model_path(str(target)) == str(target)

from datetime import datetime
from zoneinfo import ZoneInfo

import pytest

from pipeline.asr_models import babel_promo_active, charge_minutes, get_asr_choice


def at(year, month, day, hour, minute=0):
    return datetime(year, month, day, hour, minute, tzinfo=ZoneInfo("Asia/Shanghai"))


def test_babel_is_default_and_open_to_anonymous_users(monkeypatch):
    monkeypatch.setattr("pipeline.asr_models.babel_promo_active", lambda: False)
    choice = get_asr_choice(None, is_logged_in=False)
    assert choice["key"] == "qwen3.1"
    assert choice["label"] == "Babel · 巴别"
    assert choice["beta"] is False
    assert choice["multiplier"] == 1
    assert choice["supports_diarization"] is True


def test_echo_cannot_be_called_after_front_end_removal():
    with pytest.raises(ValueError, match="下线"):
        get_asr_choice("mimo", is_logged_in=True)


def test_promo_boundaries_are_exact_and_server_side():
    assert babel_promo_active(at(2026, 12, 23, 23, 59)) is False
    assert babel_promo_active(at(2026, 12, 24, 3, 59)) is False
    assert babel_promo_active(at(2026, 12, 24, 4, 0)) is True
    assert babel_promo_active(at(2027, 1, 24, 3, 59)) is True
    assert babel_promo_active(at(2027, 1, 24, 4, 0)) is False


def test_charge_minutes_uses_floor_only_during_discount():
    promo_choice = get_asr_choice("qwen3.1", is_logged_in=False)
    promo_choice["multiplier"] = 0.8
    assert charge_minutes(12, promo_choice) == 9
    assert charge_minutes(1, promo_choice) == 1
    normal_choice = dict(promo_choice, multiplier=1)
    assert charge_minutes(12, normal_choice) == 12
    assert charge_minutes(1, normal_choice) == 1


def test_api_model_catalog_uses_server_pricing(monkeypatch):
    monkeypatch.setattr("pipeline.asr_models.babel_promo_active", lambda: False)
    from fastapi.testclient import TestClient
    from main import app
    with TestClient(app) as client:
        response = client.get("/api/asr/models")
    assert response.status_code == 200
    data = response.json()
    assert data["default"] == "qwen3.1"
    assert len(data["models"]) == 1
    model = data["models"][0]
    assert model["key"] == "qwen3.1"
    assert model["beta"] is False
    assert model["multiplier"] == 1
    assert model["promo_start"] == "2026-12-24 04:00"
    assert model["promo_end"] == "2027-01-24 04:00"


def test_submit_anonymous_uses_same_promo_minutes_for_precheck_and_task(monkeypatch):
    from unittest.mock import AsyncMock
    from fastapi.testclient import TestClient
    from main import app, tasks

    consume = AsyncMock()
    monkeypatch.setattr("pipeline.asr_models.babel_promo_active", lambda: True)
    monkeypatch.setattr("main.check_and_consume_anon", consume)
    monkeypatch.setattr("main.run_pipeline", AsyncMock())
    with TestClient(app) as client:
        response = client.post("/api/submit", json={
            "source": "bilibili_url", "url": "https://example.com/video", "est_minutes": 12,
        })
    assert response.status_code == 200
    task = tasks[response.json()["task_id"]]
    assert task["billable_minutes"] == 9
    assert consume.await_args.args[1] == 9
    tasks.pop(task["task_id"], None)


def test_submit_logged_in_precheck_keeps_safety_margin(monkeypatch):
    from types import SimpleNamespace
    from unittest.mock import AsyncMock
    from fastapi.testclient import TestClient
    from main import app, tasks
    from auth.dependencies import get_current_user_optional

    check = AsyncMock()
    monkeypatch.setattr("pipeline.asr_models.babel_promo_active", lambda: True)
    monkeypatch.setattr("main.check_minutes", check)
    monkeypatch.setattr("main.run_pipeline", AsyncMock())
    user = SimpleNamespace(uid=123456)
    app.dependency_overrides[get_current_user_optional] = lambda: user
    try:
        with TestClient(app) as client:
            response = client.post("/api/submit", json={
                "source": "bilibili_url", "url": "https://example.com/video", "est_minutes": 12,
            })
        assert response.status_code == 200
        task = tasks[response.json()["task_id"]]
        assert task["billable_minutes"] == 9
        assert check.await_args.args[0] == user.uid
        assert check.await_args.args[1] == 11
        tasks.pop(task["task_id"], None)
    finally:
        app.dependency_overrides.clear()


def test_upload_anonymous_uses_same_promo_minutes(monkeypatch):
    from unittest.mock import AsyncMock
    from fastapi.testclient import TestClient
    from main import app, tasks, cleanup_temp_files

    consume = AsyncMock()
    monkeypatch.setattr("pipeline.asr_models.babel_promo_active", lambda: True)
    monkeypatch.setattr("main.check_and_consume_anon", consume)
    monkeypatch.setattr("main.probe_media_duration", lambda _path: 681.0)
    monkeypatch.setattr("main.run_pipeline_from_file", AsyncMock())
    with TestClient(app) as client:
        response = client.post("/api/upload", files={"file": ("sample.mp4", b"test-video", "video/mp4")})
    assert response.status_code == 200
    task_id = response.json()["task_id"]
    task = tasks[task_id]
    assert task["billable_minutes"] == 9
    assert consume.await_args.args[1] == 9
    cleanup_temp_files(task_id)
    tasks.pop(task_id, None)


def test_submit_rejects_retired_echo_key():
    from fastapi.testclient import TestClient
    from main import app
    with TestClient(app) as client:
        response = client.post("/api/submit", json={
            "source": "bilibili_url", "url": "https://example.com/video", "est_minutes": 12,
            "asr_model": "mimo",
        })
    assert response.status_code == 400
    assert "下线" in response.json()["detail"]

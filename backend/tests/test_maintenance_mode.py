from types import SimpleNamespace

from fastapi.testclient import TestClient

from auth.dependencies import get_admin_user
from main import app, _MAINTENANCE_PRESETS, _MAINTENANCE_ENV


def reset_maintenance():
    import main
    main._maintenance_runtime = False
    main._maintenance_kind = "migration"
    main._maintenance_title = _MAINTENANCE_PRESETS["migration"]["title"]
    main._maintenance_message = _MAINTENANCE_PRESETS["migration"]["message"]


def test_maintenance_presets_and_custom_copy():
    reset_maintenance()
    admin = SimpleNamespace(uid=100001, is_admin=True)
    app.dependency_overrides[get_admin_user] = lambda: admin
    try:
        with TestClient(app) as client:
            response = client.post("/api/admin/maintenance", json={
                "enabled": True,
                "kind": "security",
            })
            assert response.status_code == 200
            assert response.json()["kind"] == "security"
            assert "异常 API 调用" in response.json()["message"]

            response = client.post("/api/submit", json={})
            assert response.status_code == 503
            assert response.json()["maintenance_kind"] == "security"
            assert "异常 API 调用" in response.json()["maintenance_message"]

            response = client.post("/api/admin/maintenance", json={
                "enabled": True,
                "kind": "custom",
                "title": "Stellaris 安全维护中",
                "message": "测试自定义维护文案",
            })
            assert response.status_code == 200
            assert response.json()["title"] == "Stellaris 安全维护中"
            assert response.json()["message"] == "测试自定义维护文案"

            response = client.post("/api/submit", json={})
            assert response.json()["maintenance_title"] == "Stellaris 安全维护中"
            assert response.json()["maintenance_message"] == "测试自定义维护文案"
            assert client.get("/health").status_code == 200
            assert client.get("/api/auth/me").status_code == 401
    finally:
        app.dependency_overrides.clear()
        reset_maintenance()


def test_maintenance_kind_is_validated_and_admin_required():
    reset_maintenance()
    with TestClient(app) as client:
        assert client.post("/api/admin/maintenance", json={
            "enabled": True,
            "kind": "not-a-kind",
        }).status_code == 401

        admin = SimpleNamespace(uid=100001, is_admin=True)
        app.dependency_overrides[get_admin_user] = lambda: admin
        try:
            response = client.post("/api/admin/maintenance", json={
                "enabled": True,
                "kind": "not-a-kind",
            })
            assert response.status_code == 422
        finally:
            app.dependency_overrides.clear()
            reset_maintenance()

import asyncio
from types import SimpleNamespace

import pytest
from fastapi.testclient import TestClient
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine
from sqlalchemy.pool import StaticPool

import auth.sms as sms_client
import auth.sms_router as sms_router
from auth.models import User
from auth.utils import (
    _login_rate, _send_code_rate, _uid_rate_buckets, create_access_token,
)
from database import Base, get_db
from main import app


@pytest.fixture(autouse=True)
def clear_auth_rate_limits(monkeypatch):
    async def allow_captcha(*args, **kwargs):
        return True

    monkeypatch.setattr(sms_router, "verify_request_captcha", allow_captcha)
    _login_rate.clear()
    _send_code_rate.clear()
    _uid_rate_buckets.clear()


def make_client():
    engine = create_async_engine(
        "sqlite+aiosqlite:///:memory:",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
    )
    session_factory = async_sessionmaker(engine, expire_on_commit=False)

    async def init_schema():
        async with engine.begin() as conn:
            await conn.run_sync(Base.metadata.create_all)

    async def override_get_db():
        async with session_factory() as session:
            yield session

    asyncio.run(init_schema())
    app.dependency_overrides[get_db] = override_get_db
    return session_factory


async def add_user(session_factory, uid=900001, phone=None):
    async with session_factory() as session:
        user = User(
            uid=uid, email=f"user{uid}@example.test", nickname="短信测试",
            avatar_seed="sms-test", phone=phone,
        )
        session.add(user)
        await session.commit()
        await session.refresh(user)
        return user


def auth_headers(user):
    return {"Authorization": f"Bearer {create_access_token(user.uid, user.email)}"}


def test_bind_phone_and_login_sms(monkeypatch):
    session_factory = make_client()
    user = asyncio.run(add_user(session_factory))
    sent = {}

    async def fake_send(phone, code):
        sent[phone] = code

    monkeypatch.setattr(sms_router, "send_sms_code", fake_send)
    try:
        with TestClient(app) as client:
            response = client.post("/api/auth/phone/send-bind-code", json={
                "phone": "13800000001", "captcha_id": None, "captcha_answer": None,
            }, headers=auth_headers(user))
            assert response.status_code == 200
            code = sent["13800000001"]

            response = client.post("/api/auth/phone/bind", json={
                "phone": "13800000001", "code": code,
            }, headers=auth_headers(user))
            assert response.status_code == 200
            assert response.json()["phone"] == "13800000001"

            response = client.post("/api/auth/sms/send-code", json={
                "phone": "13800000001", "captcha_id": None, "captcha_answer": None,
            })
            assert response.status_code == 200
            login_code = sent["13800000001"]

            response = client.post("/api/auth/login-sms", json={
                "phone": "13800000001", "code": login_code,
            })
            assert response.status_code == 200
            assert response.json()["token"]
            assert response.json()["user"]["uid"] == user.uid
            assert response.json()["user"]["phone"] == "13800000001"

            # 验证码一次性使用，不能重放。
            assert client.post("/api/auth/login-sms", json={
                "phone": "13800000001", "code": login_code,
            }).status_code == 400
    finally:
        app.dependency_overrides.clear()


def test_wrong_sms_code_and_binding_conflict(monkeypatch):
    session_factory = make_client()
    asyncio.run(add_user(session_factory, uid=900002))
    asyncio.run(add_user(session_factory, uid=900003, phone="13800000002"))
    sent = {}

    async def fake_send(phone, code):
        sent[phone] = code

    monkeypatch.setattr(sms_router, "send_sms_code", fake_send)
    try:
        with TestClient(app) as client:
            assert client.post("/api/auth/sms/send-code", json={
                "phone": "13800000002", "captcha_id": None, "captcha_answer": None,
            }).status_code == 200
            code = sent["13800000002"]
            assert client.post("/api/auth/login-sms", json={
                "phone": "13800000002", "code": "000000",
            }).status_code == 400
            # 已绑定其他用户的手机号不能被再次绑定。
            current = asyncio.run(add_user(session_factory, uid=900004))
            assert client.post("/api/auth/phone/send-bind-code", json={
                "phone": "13800000002", "captcha_id": None, "captcha_answer": None,
            }, headers=auth_headers(current)).status_code == 409
            assert code
    finally:
        app.dependency_overrides.clear()


def test_sdk_uses_template_code_and_rejects_non_ok(monkeypatch):
    captured = {}

    class FakeClient:
        async def send_sms_with_options_async(self, request, runtime):
            captured["request"] = request
            return SimpleNamespace(body=SimpleNamespace(code="OK"))

    monkeypatch.setattr(sms_client, "SMS_ENABLED", True)
    monkeypatch.setattr(sms_client, "_client", FakeClient())
    monkeypatch.setattr(sms_client, "ALIBABA_SMS_SIGN_NAME", "北京优云星互联网科技")
    monkeypatch.setattr(sms_client, "ALIBABA_SMS_TEMPLATE_CODE", "SMS_TEST")
    asyncio.run(sms_client.send_sms_code("13800000001", "123456"))
    request = captured["request"]
    assert request.phone_numbers == "13800000001"
    assert request.sign_name == "北京优云星互联网科技"
    assert request.template_code == "SMS_TEST"
    assert request.template_param == '{"code": "123456"}'

    class FailedClient(FakeClient):
        async def send_sms_with_options_async(self, request, runtime):
            return SimpleNamespace(body=SimpleNamespace(code="isv.BUSINESS_LIMIT"))

    monkeypatch.setattr(sms_client, "_client", FailedClient())
    with pytest.raises(sms_client.SmsSendError):
        asyncio.run(sms_client.send_sms_code("13800000001", "123456"))

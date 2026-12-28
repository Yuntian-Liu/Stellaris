from types import SimpleNamespace

import auth.captcha as captcha_module


class DummyRequest:
    def __init__(self, headers=None):
        self.headers = headers or {}
        self.client = SimpleNamespace(host="127.0.0.1")


def test_esa_requires_verify_param(monkeypatch):
    monkeypatch.setattr(captcha_module, "esa_captcha_enabled", lambda: True)
    import asyncio
    assert asyncio.run(captcha_module.verify_request_captcha(DummyRequest(), None, None)) is False
    request = DummyRequest({"captcha-verify-param": "signed-token"})
    assert asyncio.run(captcha_module.verify_request_captcha(request, None, None)) is True


def test_self_mode_keeps_original_validator(monkeypatch):
    monkeypatch.setattr(captcha_module, "esa_captcha_enabled", lambda: False)
    called = {}

    async def fake_verify(captcha_id, answer, remote_ip):
        called["args"] = (captcha_id, answer, remote_ip)
        return True

    monkeypatch.setattr(captcha_module, "verify_captcha", fake_verify)
    import asyncio
    result = asyncio.run(captcha_module.verify_request_captcha(DummyRequest(), "id", "answer"))
    assert result is True
    assert called["args"] == ("id", "answer", "127.0.0.1")

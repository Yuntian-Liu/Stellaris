import asyncio
import json

import diagnostics


def test_sms_and_esa_diagnostics_only_export_flags(monkeypatch):
    monkeypatch.setattr(diagnostics, "SMS_ENABLED", True)
    monkeypatch.setattr(diagnostics, "ALIBABA_CLOUD_ACCESS_KEY_ID", "test-key-id")
    monkeypatch.setattr(diagnostics, "ALIBABA_CLOUD_ACCESS_KEY_SECRET", "test-key-secret")
    monkeypatch.setattr(diagnostics, "ALIBABA_SMS_SIGN_NAME", "测试签名")
    monkeypatch.setattr(diagnostics, "ALIBABA_SMS_TEMPLATE_CODE", "SMS_TEST")
    monkeypatch.setattr(diagnostics, "ALIYUN_CAPTCHA_PREFIX", "esa-test-prefix")
    monkeypatch.setattr(diagnostics, "esa_captcha_enabled", lambda: True)

    result = asyncio.run(diagnostics.build_diagnostics(999999, "test-version", {}))
    flags = result["config_flags"]
    assert flags["captcha"] == "esa"
    assert flags["aliyun_captcha_prefix_set"] is True
    assert flags["sms_enabled"] is True
    assert flags["sms_access_key_id_set"] is True
    assert flags["sms_access_key_secret_set"] is True
    assert flags["sms_sign_name_set"] is True
    assert flags["sms_template_code_set"] is True

    exported = json.dumps(result, ensure_ascii=False)
    assert "test-key-id" not in exported
    assert "test-key-secret" not in exported
    assert "SMS_TEST" not in exported
    assert "esa-test-prefix" not in exported

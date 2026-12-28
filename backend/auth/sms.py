"""阿里云短信发送：官方 SDK 异步封装，凭证只从服务端环境变量读取。"""
import json

from alibabacloud_dysmsapi20170525.client import Client as DysmsapiClient
from alibabacloud_dysmsapi20170525 import models as dysmsapi_models
from alibabacloud_tea_openapi import models as open_api_models
from alibabacloud_tea_util import models as util_models

from config import (
    ALIBABA_CLOUD_ACCESS_KEY_ID,
    ALIBABA_CLOUD_ACCESS_KEY_SECRET,
    ALIBABA_SMS_SIGN_NAME,
    ALIBABA_SMS_TEMPLATE_CODE,
    SMS_ENABLED,
)


class SmsSendError(RuntimeError):
    def __init__(self, code: str):
        self.code = code
        super().__init__(code)


def mask_phone(phone: str) -> str:
    return f"{phone[:3]}****{phone[-4:]}" if len(phone) >= 7 else "***"


_client = None


def _get_client():
    global _client
    if _client is None:
        if not all((ALIBABA_CLOUD_ACCESS_KEY_ID, ALIBABA_CLOUD_ACCESS_KEY_SECRET,
                    ALIBABA_SMS_SIGN_NAME, ALIBABA_SMS_TEMPLATE_CODE)):
            raise SmsSendError("SMS_NOT_CONFIGURED")
        config = open_api_models.Config(
            access_key_id=ALIBABA_CLOUD_ACCESS_KEY_ID,
            access_key_secret=ALIBABA_CLOUD_ACCESS_KEY_SECRET,
        )
        config.endpoint = "dysmsapi.aliyuncs.com"
        _client = DysmsapiClient(config)
    return _client


async def send_sms_code(phone: str, code: str) -> None:
    """发送验证码。开发模式仅打印日志；生产仅接受 Code=OK，不自行重复重试。"""
    if not SMS_ENABLED:
        print(f"[DEV] Stellaris 短信验证码 → {mask_phone(phone)} : {code}")
        return
    request = dysmsapi_models.SendSmsRequest(
        phone_numbers=phone,
        sign_name=ALIBABA_SMS_SIGN_NAME,
        template_code=ALIBABA_SMS_TEMPLATE_CODE,
        template_param=json.dumps({"code": code}),
    )
    response = await _get_client().send_sms_with_options_async(
        request, util_models.RuntimeOptions(),
    )
    if response.body.code != "OK":
        raise SmsSendError(response.body.code or "SMS_SEND_FAILED")

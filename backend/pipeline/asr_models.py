"""
用户可选 ASR 模型目录与计费规则（V1.6.8）

- Babel 自 2026-12-24 起转为正式默认模型；Echo 仅从用户目录下线，
  底层 Mimo 实现与历史账单不变。
- 倍率常态为 1x。首月优惠窗口为 [2026-12-24 04:00, 2027-01-24 04:00)，
  按 0.8x 分钟额度并向下取整；窗口外恢复 1x。
- 用户侧分钟按 时长×multiplier 扣费；token usage 仅记真实成本。
- 密钥永远只在环境变量，本目录不含敏感信息。
"""
import math
from datetime import datetime
from zoneinfo import ZoneInfo

ASR_MODELS = {
    "qwen3.1": {
        "key": "qwen3.1",
        "label": "Babel · 巴别",
        "engine": "qwen_audio_sync",
        "beta": False,
        "languages": "中 / 英 / 日 / 韩等 31 种语言自动识别",
        "desc": "正式默认模型，识别更准确、处理更快，支持多语言与说话人分离",
        "supports_diarization": True,
        "pricing": {"mode": "per_token", "input": 1.094, "output": 3.427},
        "model_name": "qwen-audio-3.1-asr-flash",
    },
}

DEFAULT_ASR_KEY = "qwen3.1"
_PROMO_START = datetime(2026, 12, 24, 4, 0, tzinfo=ZoneInfo("Asia/Shanghai"))
_PROMO_END = datetime(2027, 1, 24, 4, 0, tzinfo=ZoneInfo("Asia/Shanghai"))


def babel_promo_active(now: datetime | None = None) -> bool:
    now = now or datetime.now(ZoneInfo("Asia/Shanghai"))
    return _PROMO_START <= now < _PROMO_END


def get_asr_choice(key: str | None, is_logged_in: bool) -> dict:
    """返回带当前倍率和优惠状态的模型配置。匿名也可使用正式默认 Babel。"""
    if not key:
        choice = ASR_MODELS[DEFAULT_ASR_KEY]
    else:
        choice = ASR_MODELS.get(key)
        if choice is None:
            if key == "mimo":
                raise ValueError("Echo · 回声已于 2026-12-24 下线，请使用 Babel · 巴别")
            raise ValueError(f"未知的识别模型：{key}")
    choice = dict(choice)
    active = babel_promo_active()
    choice.update({
        "multiplier": 0.8 if active else 1,
        "promo_active": active,
        "promo_start": "2026-12-24 04:00",
        "promo_end": "2027-01-24 04:00",
    })
    return choice


def charge_minutes(duration_minutes: int, choice: dict) -> int:
    """服务端最终计费分钟：优惠期向下取整，常态向上取整，最低 1 分钟。"""
    raw = duration_minutes * choice["multiplier"]
    if choice["multiplier"] < 1:
        return max(1, math.floor(raw))
    return max(1, math.ceil(raw))

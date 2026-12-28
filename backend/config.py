"""
Stellaris 全局配置
集中管理所有可调参数：路径、限制、密钥、FFmpeg 位置等
"""
import os
from pathlib import Path

# ── 自动加载 .env（不覆盖已有环境变量）────────
try:
    from dotenv import load_dotenv
    _env_path = Path(__file__).resolve().parent / ".env"
    if _env_path.exists():
        load_dotenv(_env_path)
except ImportError:
    pass  # python-dotenv 未安装时跳过，用系统环境变量

# ===== 项目根目录 =====
BASE_DIR = Path(__file__).resolve().parent.parent

# ===== 临时文件目录（用户下载的字幕 SRT/TXT/MD;生产必须持久化,走环境变量指向 Volume）=====
# strip() 防御：PaaS 控制台粘贴变量值容易带空格，Path(" /app/...") 会变相对路径静默写错地方
TMP_DIR = Path(os.getenv("TMP_DIR", str(BASE_DIR / "tmp")).strip())
TMP_DIR.mkdir(parents=True, exist_ok=True)

# ===== FFmpeg 路径（跨平台）=====
# 注意：yt-dlp 的 --ffmpeg-location 只认「完整路径或目录」，不接受裸命令名 "ffmpeg"，
# 所以 Mac/Linux 用 shutil.which 把 PATH 里的 ffmpeg 解析成完整路径再赋值。
# （直接 subprocess 调 ffmpeg 那几处也兼容完整路径，所以一个变量两种用法都对。）
# 任何平台都可在 backend/.env 用 FFMPEG_PATH / FFPROBE_PATH 覆盖。
import shutil
import sys
if sys.platform == "win32":
    # Windows：winget 装在用户目录且未加入 PATH，故写死完整路径
    _FFMPEG_DEFAULT = (
        r"C:\Users\Yuntian\AppData\Local\Microsoft\WinGet\Packages"
        r"\Gyan.FFmpeg_Microsoft.Winget.Source_8wekyb3d8bbwe"
        r"\ffmpeg-8.1.2-full_build\bin\ffmpeg.exe"
    )
else:
    # Mac（brew）/ Linux（apt）：ffmpeg 在 PATH 里，解析成完整路径供 yt-dlp 使用
    _FFMPEG_DEFAULT = shutil.which("ffmpeg") or "ffmpeg"
FFMPEG_PATH = os.getenv("FFMPEG_PATH", _FFMPEG_DEFAULT)
# ffprobe 推导："ffmpeg"→"ffprobe" 同时兼容带 .exe 后缀，Mac/Windows 通用
FFPROBE_PATH = os.getenv(
    "FFPROBE_PATH", FFMPEG_PATH.replace("ffmpeg", "ffprobe")
)

# ===== 服务器资源限制（4GB RAM 生存策略）=====
MAX_CONCURRENT_TASKS = 1          # 串行处理，防 OOM
MIN_DISK_SPACE_MB = 10 * 1024    # 预留 10GB 安全空间
MAX_VIDEO_SIZE_MB = 2048         # 单视频最大 2GB
MAX_AUDIO_SIZE_MB = 500          # 抽出音频最大 500MB

# ===== B站下载配置 =====
BILIBILI_FORMAT = "bestaudio"     # 只下音频（不需要画面）
DOWNLOAD_TIMEOUT_SEC = 300        # 下载超时 5 分钟

# ===== ASR 配置（小米 Mimo）=====
MIMO_API_KEY = os.getenv("MIMO_API_KEY", "")
MIMO_BASE_URL = "https://api.xiaomimimo.com/v1"
MIMO_MODEL = "mimo-v2.5-asr"

# ===== ASR beta 模型（阿里百炼 Qwen-Audio，多语言）=====
# 同步非流式/流式 HTTP 接口（multimodal-generation），httpx 直调，无 SDK 依赖
DASHSCOPE_API_KEY = os.getenv("DASHSCOPE_API_KEY", "")
# 默认新加坡地域老域名（与 Zeabur 服务器同城）；新域名需拼 WorkspaceId，用 env 覆盖：
# https://{WorkspaceId}.ap-southeast-1.maas.aliyuncs.com
DASHSCOPE_BASE_URL = os.getenv("DASHSCOPE_BASE_URL", "https://dashscope-intl.aliyuncs.com")

# ===== LLM 配置（DeepSeek，OpenAI 兼容接口）=====
# 切换模型只需改这三个值：base_url / api_key / model
LLM_API_KEY = os.getenv("LLM_API_KEY", "")
LLM_BASE_URL = os.getenv("LLM_BASE_URL", "https://api.deepseek.com/v1")
LLM_MODEL = os.getenv("LLM_MODEL", "deepseek-v4-pro")

# ===== 字幕导出格式 =====
DEFAULT_EXPORT_FORMATS = ["srt", "txt"]

# ===== 成本预估模型（/api/estimate 用）=====
# 中文口语平均语速（字/分钟），用于预估转写字数
SPEECH_CHARS_PER_MIN = 240
# DeepSeek 中文 token 折算：约 1 token / 1.5 字
CHARS_PER_TOKEN = 1.5
# 语义分段为「输入原文 + 输出分段文本」两次开销，总 token ≈ 输入 × 2
LLM_TOKEN_ROUNDTRIP_FACTOR = 2.0


# ===== 用户系统（Auth）配置 =====
# 数据目录（SQLite 数据库文件存放处，已 gitignore;支持环境变量指向 Volume;strip 防空格污染，同 TMP_DIR）
DATA_DIR = Path(os.getenv("DATA_DIR", str(BASE_DIR / "backend" / "data")).strip())
DATA_DIR.mkdir(parents=True, exist_ok=True)
# SQLAlchemy async URL（aiosqlite driver；as_posix() 避免 Windows 反斜杠）
DATABASE_URL = os.getenv("DATABASE_URL", f"sqlite+aiosqlite:///{DATA_DIR.as_posix()}/stellaris.db")

# JWT（对标 Datelife：HS256，30 天有效期）
JWT_SECRET = os.getenv("JWT_SECRET", "dev-secret-change-me")
if JWT_SECRET == "dev-secret-change-me":
    # 生产环境默认值=公开密钥=任何人可签发任意用户 token，必须阻断启动（stdout 警告可能被吞）
    if os.getenv("IS_PROD", "false").lower() == "true":
        raise SystemExit("[SECURITY] FATAL: 生产环境必须设置 JWT_SECRET 环境变量（>=32 字符随机值）")
    print("[SECURITY] 警告：JWT_SECRET 未设置，使用默认值！生产环境务必通过环境变量覆盖！")
JWT_ALGORITHM = "HS256"
JWT_EXPIRE_DAYS = 30

# Resend 邮件（域名 ytunx.com，需先在 Resend 后台完成 SPF/DKIM 验证）
RESEND_API_KEY = os.getenv("RESEND_API_KEY", "")
RESEND_FROM = os.getenv("RESEND_FROM", "Stellaris <noreply@ytunx.com>")

# 阿里云短信（仅后端调用；默认关闭，开发模式验证码打印日志）
ALIBABA_CLOUD_ACCESS_KEY_ID = os.getenv("ALIBABA_CLOUD_ACCESS_KEY_ID", "")
ALIBABA_CLOUD_ACCESS_KEY_SECRET = os.getenv("ALIBABA_CLOUD_ACCESS_KEY_SECRET", "")
ALIBABA_SMS_SIGN_NAME = os.getenv("ALIBABA_SMS_SIGN_NAME", "")
ALIBABA_SMS_TEMPLATE_CODE = os.getenv("ALIBABA_SMS_TEMPLATE_CODE", "")
SMS_ENABLED = os.getenv("SMS_ENABLED", "false").lower() == "true"

# 人机验证：默认自托管；ESA 仅在显式启用且配置身份标后生效
CAPTCHA_PROVIDER = os.getenv("CAPTCHA_PROVIDER", "self").strip().lower()
ALIYUN_CAPTCHA_PREFIX = os.getenv("ALIYUN_CAPTCHA_PREFIX", "").strip()


def esa_captcha_enabled() -> bool:
    return CAPTCHA_PROVIDER == "esa" and bool(ALIYUN_CAPTCHA_PREFIX)

# 运行环境（true=真实发邮件+强制人机验证；false=验证码打印日志+人机验证 bypass）
IS_PROD = os.getenv("IS_PROD", "false").lower() == "true"

# CORS 白名单（逗号分隔）。dev 默认 localhost；生产同源无需 CORS，分离部署时通过 env 设实际域名
# P0-5 安全：从 allow_origins=["*"] 收敛为白名单
ALLOWED_ORIGINS = [o.strip() for o in os.getenv(
    "ALLOWED_ORIGINS", "http://localhost:3000,http://localhost:5173,http://127.0.0.1:3000"
).split(",") if o.strip()]

# ===== 数据库自动备份（腾讯云 COS）=====
# 留空（COS_SECRET_ID/KEY 或 BUCKET 任一为空）则自动禁用备份，本地开发零负担
# 子用户密钥（仅 QcloudCOSFullAccess 权限，隔离风险）；Bucket 新加坡地域（免备案、与服务器同城）
COS_SECRET_ID = os.getenv("COS_SECRET_ID", "")
COS_SECRET_KEY = os.getenv("COS_SECRET_KEY", "")
COS_BUCKET = os.getenv("COS_BUCKET", "")            # 如 stellaris-backup-1309360987
COS_REGION = os.getenv("COS_REGION", "ap-singapore")
COS_BACKUP_RETAIN_DAYS = int(os.getenv("COS_BACKUP_RETAIN_DAYS", "7"))  # 保留天数


VAULT_TOKEN = os.getenv("VAULT_TOKEN", "")   # 文件柜 API 通道（Kimi curl 直传）；未配 → 通道整体关闭

# ===== 爱发电（会员开通）=====
# 店铺主页（会员卡"开通"按钮跳转；方案建好后换具体方案链接）
AFDIAN_SHOP_URL = os.getenv("AFDIAN_SHOP_URL", "")
# 开发者后台凭证（webhook 验签不依赖，query-order 反查/人工核验用）
AFDIAN_USER_ID = os.getenv("AFDIAN_USER_ID", "")
AFDIAN_API_TOKEN = os.getenv("AFDIAN_API_TOKEN", "")
# 方案映射（JSON）：{"plan_id": {"tier": "voyager", "days": 30}, "试用plan_id": {"tier": "voyager", "days": 7}}
AFDIAN_PLAN_MAP = os.getenv("AFDIAN_PLAN_MAP", "{}")
# 各档位方案直链（JSON）：{"stargazer": "https://ifdian.net/a/xxx?plan_id=...", ...}
# 未配的档位回退用 AFDIAN_SHOP_URL；前端跳转时自动附带 custom_order_id=UID
AFDIAN_PLAN_URLS = os.getenv("AFDIAN_PLAN_URLS", "{}")
# webhook RSA 验签公钥（爱发电官方公钥，开发者文档固定值；env 可覆盖便于测试）
AFDIAN_PUBLIC_KEY = os.getenv("AFDIAN_PUBLIC_KEY", (
    "-----BEGIN PUBLIC KEY-----\n"
    "MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEAwwdaCg1Bt+UKZKs0R54y\n"
    "lYnuANma49IpgoOwNmk3a0rhg/PQuhUJ0EOZSowIC44l0K3+fqGns3Ygi4AfmEfS\n"
    "4EKbdk1ahSxu7Zkp2rHMt+R9GarQFQkwSS/5x1dYiHNVMiR8oIXDgjmvxuNes2Cr\n"
    "8fw9dEF0xNBKdkKgG2qAawcN1nZrdyaKWtPVT9m2Hl0ddOO9thZmVLFOb9NVzgYf\n"
    "jEgI+KWX6aY19Ka/ghv/L4t1IXmz9pctablN5S0CRWpJW3Cn0k6zSXgjVdKm4uN7\n"
    "jRlgSRaf/Ind46vMCm3N2sgwxu/g3bnooW+db0iLo13zzuvyn727Q3UDQ0MmZcEW\n"
    "MQIDAQAB\n"
    "-----END PUBLIC KEY-----"
))

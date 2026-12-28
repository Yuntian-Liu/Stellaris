"""手机号验证码登录与绑定：复用 Stellaris 本地用户和 JWT，不引入第二套会话。"""
import hashlib
import hmac
import logging
import re
from datetime import datetime, timedelta, timezone

from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, Request
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from config import JWT_SECRET
from database import get_db
from auth.captcha import verify_request_captcha
from auth.dependencies import get_current_user
from auth.models import SmsVerificationCode, User
from auth.schemas import (
    LoginCodeResponse, SendCodeResponse, SmsBindRequest,
    SmsLoginRequest, SmsSendCodeRequest, UserPublic,
)
from auth.sms import mask_phone, send_sms_code
from auth.utils import (
    check_login_rate, check_send_code_rate, check_uid_rate,
    create_access_token, generate_code, get_client_ip,
)

logger = logging.getLogger(__name__)
router = APIRouter(prefix="/api/auth", tags=["auth-sms"])

CODE_EXPIRE_MINUTES = 5
CODE_MAX_ATTEMPTS = 5


def _user_public(user: User) -> UserPublic:
    return UserPublic(
        uid=user.uid, email=user.email, nickname=user.nickname,
        avatar_seed=user.avatar_seed, bio=user.bio, is_admin=user.is_admin,
        phone=user.phone,
    )


def _normalize_phone(raw: str) -> str:
    phone = (raw or "").strip()
    if not re.fullmatch(r"1[3-9]\d{9}", phone):
        raise HTTPException(status_code=422, detail="请输入正确的 11 位手机号")
    return phone


def _code_digest(phone: str, purpose: str, code: str) -> str:
    return hmac.new(
        JWT_SECRET.encode("utf-8"),
        f"{phone}:{purpose}:{code}".encode("utf-8"),
        hashlib.sha256,
    ).hexdigest()


def _is_expired(expires_at: datetime) -> bool:
    now = datetime.now(timezone.utc)
    exp = expires_at if expires_at.tzinfo else expires_at.replace(tzinfo=timezone.utc)
    return now > exp


async def _send_sms_safe(phone: str, code: str) -> None:
    try:
        await send_sms_code(phone, code)
    except Exception as e:
        logger.error("短信验证码发送失败: phone=%s error=%s", mask_phone(phone), type(e).__name__)


def _check_send_rate(request: Request, phone: str) -> None:
    if not check_send_code_rate(get_client_ip(request)):
        raise HTTPException(status_code=429, detail="发送过于频繁，请 1 分钟后再试")
    if not check_uid_rate("sms_send", int(phone), 5, 3600):
        raise HTTPException(status_code=429, detail="该手机号获取验证码过于频繁，请稍后再试")


async def _issue_code(db: AsyncSession, phone: str, purpose: str) -> str:
    code = generate_code()
    expires_at = datetime.now(timezone.utc) + timedelta(minutes=CODE_EXPIRE_MINUTES)
    record = await db.get(SmsVerificationCode, (phone, purpose))
    if record:
        record.code_digest = _code_digest(phone, purpose, code)
        record.expires_at = expires_at
        record.attempts = 0
    else:
        record = SmsVerificationCode(
            phone=phone, purpose=purpose,
            code_digest=_code_digest(phone, purpose, code),
            expires_at=expires_at, attempts=0,
        )
        db.add(record)
    await db.commit()
    return code


async def _verify_code(db: AsyncSession, phone: str, purpose: str, code: str) -> SmsVerificationCode:
    record = await db.get(SmsVerificationCode, (phone, purpose))
    if not record or _is_expired(record.expires_at) or record.attempts >= CODE_MAX_ATTEMPTS:
        raise HTTPException(status_code=400, detail="验证码错误或已过期")
    if not hmac.compare_digest(record.code_digest, _code_digest(phone, purpose, code)):
        record.attempts += 1
        await db.commit()
        raise HTTPException(status_code=400, detail="验证码错误或已过期")
    return record


async def _check_captcha(request: Request, req: SmsSendCodeRequest) -> None:
    if not await verify_request_captcha(request, req.captcha_id, req.captcha_answer):
        raise HTTPException(status_code=403, detail="人机验证失败，请重试")


@router.post("/sms/send-code", response_model=SendCodeResponse)
async def send_login_sms_code(
    req: SmsSendCodeRequest,
    request: Request,
    background: BackgroundTasks,
    db: AsyncSession = Depends(get_db),
):
    phone = _normalize_phone(req.phone)
    await _check_captcha(request, req)
    _check_send_rate(request, phone)
    code = await _issue_code(db, phone, "login")
    background.add_task(_send_sms_safe, phone, code)
    return SendCodeResponse()


@router.post("/login-sms", response_model=LoginCodeResponse)
async def login_sms(
    req: SmsLoginRequest,
    request: Request,
    db: AsyncSession = Depends(get_db),
):
    if not check_login_rate(get_client_ip(request)):
        raise HTTPException(status_code=429, detail="尝试过于频繁，请稍后再试")
    phone = _normalize_phone(req.phone)
    record = await _verify_code(db, phone, "login", req.code)
    result = await db.execute(select(User).where(User.phone == phone))
    user = result.scalar_one_or_none()
    await db.delete(record)
    await db.commit()
    if not user:
        # 不暴露手机号是否已注册或绑定；绑定需在已有账号登录态下完成。
        raise HTTPException(status_code=400, detail="手机号或验证码不正确")
    token = create_access_token(user.uid, user.email)
    return LoginCodeResponse(token=token, user=_user_public(user))


@router.post("/phone/send-bind-code", response_model=SendCodeResponse)
async def send_bind_sms_code(
    req: SmsSendCodeRequest,
    request: Request,
    background: BackgroundTasks,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    phone = _normalize_phone(req.phone)
    await _check_captcha(request, req)
    _check_send_rate(request, phone)
    if not check_uid_rate("sms_bind", current_user.uid, 5, 3600):
        raise HTTPException(status_code=429, detail="操作过于频繁，请稍后再试")
    if current_user.phone == phone:
        raise HTTPException(status_code=400, detail="该手机号已绑定当前账号")
    result = await db.execute(select(User.uid).where(User.phone == phone))
    if result.scalar_one_or_none() is not None:
        raise HTTPException(status_code=409, detail="该手机号已绑定其他账号")
    code = await _issue_code(db, phone, "bind")
    background.add_task(_send_sms_safe, phone, code)
    return SendCodeResponse()


@router.post("/phone/bind", response_model=UserPublic)
async def bind_phone(
    req: SmsBindRequest,
    request: Request,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    if not check_login_rate(get_client_ip(request)):
        raise HTTPException(status_code=429, detail="尝试过于频繁，请稍后再试")
    phone = _normalize_phone(req.phone)
    if current_user.phone == phone:
        return _user_public(current_user)
    result = await db.execute(select(User.uid).where(User.phone == phone))
    if result.scalar_one_or_none() is not None:
        raise HTTPException(status_code=409, detail="该手机号已绑定其他账号")
    record = await _verify_code(db, phone, "bind", req.code)
    current_user.phone = phone
    current_user.phone_verified_at = datetime.now(timezone.utc).replace(tzinfo=None)
    await db.delete(record)
    try:
        await db.commit()
    except IntegrityError:
        await db.rollback()
        raise HTTPException(status_code=409, detail="该手机号已绑定其他账号")
    return _user_public(current_user)

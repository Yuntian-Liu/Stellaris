"""AI 双向反馈 — 独立于任务内容与工单的反馈数据。

反馈不随任务清理而删除。默认只保存投票与定位信息；原文仅在用户明确授权后，
由服务端从任务或对话记录读取，避免信任前端上传的内容。
"""
from datetime import datetime, timedelta, timezone

from sqlalchemy import DateTime, Integer, String, Text, Boolean, JSON, select
from sqlalchemy.orm import Mapped, mapped_column
from sqlalchemy.sql import func

from billing_store import _iso_utc
from database import Base, async_session


class AIFeedbackRecord(Base):
    __tablename__ = "ai_feedback"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    user_uid: Mapped[int] = mapped_column(Integer, index=True, nullable=False)
    task_id: Mapped[str] = mapped_column(String(64), index=True)
    chat_message_id: Mapped[int | None] = mapped_column(Integer, nullable=True, index=True)
    target_type: Mapped[str] = mapped_column(String(16))       # transcript/summary/md/chat
    vote: Mapped[str] = mapped_column(String(8))               # up/down
    reasons: Mapped[list] = mapped_column(JSON, default=list)
    comment: Mapped[str | None] = mapped_column(Text, nullable=True)
    include_original: Mapped[bool] = mapped_column(Boolean, default=False)
    original_content: Mapped[str | None] = mapped_column(Text, nullable=True)
    app_version: Mapped[str] = mapped_column(String(32))
    model_key: Mapped[str | None] = mapped_column(String(64), nullable=True)
    ticket_id: Mapped[int | None] = mapped_column(Integer, nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime, server_default=func.now())
    updated_at: Mapped[datetime] = mapped_column(
        DateTime, server_default=func.now(), onupdate=func.now(),
    )


def _to_dict(r: AIFeedbackRecord, *, include_original=False) -> dict:
    return {
        "id": r.id,
        "user_uid": r.user_uid,
        "task_id": r.task_id,
        "chat_message_id": r.chat_message_id,
        "target_type": r.target_type,
        "vote": r.vote,
        "reasons": r.reasons or [],
        "comment": r.comment,
        "include_original": bool(r.include_original),
        "has_original": bool(r.original_content),
        "app_version": r.app_version,
        "model_key": r.model_key,
        "ticket_id": r.ticket_id,
        "created_at": _iso_utc(r.created_at),
        "updated_at": _iso_utc(r.updated_at),
        **({"original_content": r.original_content} if include_original else {}),
    }


async def read_target_original(target_type: str, task: dict, chat_message_id: int | None) -> str | None:
    """从可信任务/对话记录读取原文；无可用上下文或任务已清理时返回 None。"""
    if task.get("cleaned"):
        return None
    if target_type == "chat":
        from chat_store import ChatMessageRecord
        async with async_session() as session:
            r = await session.get(ChatMessageRecord, chat_message_id)
            if r and r.task_id == task["task_id"] and r.role == "assistant":
                return r.content
        return None

    from history_store import get_task_content
    content = await get_task_content(task["task_id"])
    key = {
        "transcript": "raw_text",
        "summary": "summary_content",
        "md": "md_content",
    }.get(target_type)
    if not key:
        return None
    if content and content.get(key):
        return content[key]
    # 内存任务兼容尚未持久化到 task_records 的新完成任务。
    return task.get(key)


async def upsert_feedback(uid: int, req, *, original_content: str | None,
                          app_version: str, model_key: str | None) -> dict:
    async with async_session() as session:
        query = select(AIFeedbackRecord).where(
            AIFeedbackRecord.user_uid == uid,
            AIFeedbackRecord.task_id == req.task_id,
            AIFeedbackRecord.target_type == req.target_type,
        )
        if req.target_type == "chat":
            query = query.where(AIFeedbackRecord.chat_message_id == req.chat_message_id)
        else:
            query = query.where(AIFeedbackRecord.chat_message_id.is_(None))
        r = (await session.execute(query)).scalar_one_or_none()
        if r is None:
            r = AIFeedbackRecord(
                user_uid=uid, task_id=req.task_id,
                chat_message_id=req.chat_message_id,
                target_type=req.target_type,
            )
            session.add(r)
        r.vote = req.vote
        r.reasons = req.reasons
        r.comment = req.comment.strip() if req.comment and req.comment.strip() else None
        r.include_original = req.include_original
        r.original_content = original_content if req.include_original else None
        r.app_version = app_version
        r.model_key = model_key
        await session.commit()
        await session.refresh(r)
        return _to_dict(r)


async def delete_feedback(fid: int, uid: int) -> bool:
    async with async_session() as session:
        r = await session.get(AIFeedbackRecord, fid)
        if not r or r.user_uid != uid:
            return False
        await session.delete(r)
        await session.commit()
        return True


async def list_user_feedback(uid: int, task_id: str) -> list[dict]:
    async with async_session() as session:
        result = await session.execute(
            select(AIFeedbackRecord)
            .where(AIFeedbackRecord.user_uid == uid, AIFeedbackRecord.task_id == task_id)
            .order_by(AIFeedbackRecord.updated_at.desc())
        )
        return [_to_dict(r) for r in result.scalars()]


async def get_user_feedback(fid: int, uid: int) -> dict | None:
    async with async_session() as session:
        r = await session.get(AIFeedbackRecord, fid)
        return _to_dict(r) if r and r.user_uid == uid else None


async def link_feedback_ticket(fid: int, uid: int, ticket_id: int) -> None:
    async with async_session() as session:
        r = await session.get(AIFeedbackRecord, fid)
        if r and r.user_uid == uid and r.ticket_id is None:
            r.ticket_id = ticket_id
            await session.commit()


async def count_user_feedback(uid: int) -> int:
    async with async_session() as session:
        result = await session.execute(
            select(AIFeedbackRecord.id).where(AIFeedbackRecord.user_uid == uid)
        )
        return len(result.scalars().all())


def _admin_filters(query, *, target_type=None, vote=None, reason=None, days=None):
    if target_type:
        query = query.where(AIFeedbackRecord.target_type == target_type)
    if vote:
        query = query.where(AIFeedbackRecord.vote == vote)
    if reason:
        query = query.where(AIFeedbackRecord.reasons.contains(f'"{reason}"'))
    if days:
        since = datetime.now(timezone.utc).replace(tzinfo=None) - timedelta(days=days)
        query = query.where(AIFeedbackRecord.updated_at >= since)
    return query


async def list_feedback_admin(*, target_type=None, vote=None, reason=None,
                              days=None, page=1, size=20) -> dict:
    async with async_session() as session:
        query = _admin_filters(
            select(AIFeedbackRecord).order_by(AIFeedbackRecord.updated_at.desc()),
            target_type=target_type, vote=vote, reason=reason, days=days,
        )
        rows = list((await session.execute(query)).scalars())
    total = len(rows)
    up = sum(r.vote == "up" for r in rows)
    down = total - up
    reason_counts = {}
    for r in rows:
        for reason in r.reasons or []:
            reason_counts[reason] = reason_counts.get(reason, 0) + 1
    offset = (max(1, page) - 1) * size
    return {
        "items": [_to_dict(r) for r in rows[offset:offset + size]],
        "total": total,
        "page": page,
        "size": size,
        "stats": {
            "up": up,
            "down": down,
            "helpful_rate": round(up / total * 100, 1) if total else None,
            "reasons": reason_counts,
        },
    }


async def get_feedback_admin(fid: int, task: dict | None = None) -> dict | None:
    async with async_session() as session:
        r = await session.get(AIFeedbackRecord, fid)
    if not r:
        return None
    # 只判断上下文是否存在，不把未授权内容带入详情。
    context_available = bool(r.original_content)
    if not context_available:
        context_available = bool(await read_target_original(
            r.target_type, task or {"task_id": r.task_id}, r.chat_message_id,
        ))
    return {
        **_to_dict(r, include_original=True),
        "context_available": context_available,
    }

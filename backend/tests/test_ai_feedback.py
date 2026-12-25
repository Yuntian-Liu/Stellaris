import asyncio
from types import SimpleNamespace

from fastapi.testclient import TestClient
from sqlalchemy import delete

from ai_feedback_store import (
    AIFeedbackRecord, delete_feedback, get_feedback_admin, list_feedback_admin,
    read_target_original, upsert_feedback,
)
from chat_store import ChatMessageRecord, save_chat_message
from database import async_session, init_db
from history_store import TaskRecord, nullify_task_content
from main import app, tasks
from models import AIFeedbackRequest
from ticket_store import SupportTicket


def run(coro):
    return asyncio.run(coro)


run(init_db())


def clean(task_id):
    async def _clean():
        async with async_session() as session:
            await session.execute(delete(AIFeedbackRecord).where(AIFeedbackRecord.task_id == task_id))
            await session.execute(delete(ChatMessageRecord).where(ChatMessageRecord.task_id == task_id))
            await session.execute(delete(TaskRecord).where(TaskRecord.task_id == task_id))
            await session.execute(delete(SupportTicket).where(SupportTicket.description.like(f"%{task_id}%")))
            await session.commit()
    run(_clean())
    tasks.pop(task_id, None)


def make_task(task_id, uid=100001):
    task = {
        "task_id": task_id,
        "owner_uid": uid,
        "status": "completed",
        "raw_text": "可信字幕原文",
        "summary_content": "可信概要原文",
        "md_content": "可信笔记原文",
        "asr_model": "qwen3.1",
    }
    tasks[task_id] = task
    run(init_db())
    return task


def request(task_id, **kwargs):
    values = {
        "task_id": task_id,
        "target_type": "summary",
        "vote": "up",
        "reasons": ["accurate"],
        "comment": None,
        "include_original": False,
    }
    values.update(kwargs)
    return AIFeedbackRequest(**values)


def test_original_is_read_by_server_and_survives_task_cleanup():
    task_id = "feedback-original-test"
    clean(task_id)
    task = make_task(task_id)
    async def create_record():
        async with async_session() as session:
            session.add(TaskRecord(
                task_id=task_id, owner_uid=100001, title="测试任务",
                raw_text=task["raw_text"], summary_content=task["summary_content"],
                md_content=task["md_content"],
            ))
            await session.commit()
    run(create_record())

    req = request(task_id, include_original=True)
    original = run(read_target_original("summary", task, None))
    assert original == "可信概要原文"
    saved = run(upsert_feedback(
        100001, req, original_content=original,
        app_version="test", model_key="llm-test",
    ))
    assert saved["has_original"] is True
    detail = run(get_feedback_admin(saved["id"], task))
    assert detail["original_content"] == "可信概要原文"

    run(nullify_task_content(task_id))
    still_there = run(get_feedback_admin(saved["id"], task))
    assert still_there["original_content"] == "可信概要原文"
    clean(task_id)


def test_vote_update_cancel_and_admin_stats():
    task_id = "feedback-vote-test"
    clean(task_id)
    task = make_task(task_id)
    req = request(task_id, vote="up", reasons=["accurate", "clear"])
    saved = run(upsert_feedback(100001, req, original_content=None,
                                app_version="test", model_key="llm-test"))
    changed = request(task_id, vote="down", reasons=["format"], comment="分式重叠")
    updated = run(upsert_feedback(100001, changed, original_content=None,
                                  app_version="test", model_key="llm-test"))
    assert updated["id"] == saved["id"]
    assert updated["vote"] == "down"
    assert updated["reasons"] == ["format"]
    assert updated["comment"] == "分式重叠"

    listing = run(list_feedback_admin(target_type="summary", vote="down", reason="format"))
    assert listing["total"] == 1
    assert listing["stats"]["down"] == 1
    assert listing["stats"]["helpful_rate"] == 0.0
    assert run(delete_feedback(saved["id"], 100001)) is True
    clean(task_id)


def test_feedback_routes_and_ticket_link():
    task_id = "feedback-route-test"
    clean(task_id)
    task = make_task(task_id)
    user = SimpleNamespace(uid=100001, is_admin=True)
    from auth.dependencies import get_current_user, get_current_user_optional, get_admin_user
    app.dependency_overrides[get_current_user] = lambda: user
    app.dependency_overrides[get_current_user_optional] = lambda: user
    app.dependency_overrides[get_admin_user] = lambda: user
    try:
        with TestClient(app) as client:
            response = client.put("/api/ai-feedback", json={
                "task_id": task_id, "target_type": "summary", "vote": "down",
                "reasons": ["format"], "comment": "排版异常", "include_original": False,
            })
            assert response.status_code == 200, response.text
            feedback = response.json()
            assert feedback["has_original"] is False

            mine = client.get("/api/ai-feedback", params={"task_id": task_id})
            assert mine.status_code == 200
            assert len(mine.json()["items"]) == 1

            ticket_response = client.post("/api/tickets", json={
                "title": "AI 内容反馈",
                "category": "ai_feedback",
                "description": f"任务 {task_id} 的公式排版异常",
                "ai_feedback_id": feedback["id"],
            })
            assert ticket_response.status_code == 200, ticket_response.text
            ticket = ticket_response.json()["ticket"]
            assert ticket["category"] == "ai_feedback"
            assert ticket["ai_feedback_id"] == feedback["id"]

            admin = client.get("/api/admin/ai-feedback", params={"vote": "down"})
            assert admin.status_code == 200
            assert admin.json()["total"] == 1
            detail = client.get(f"/api/admin/ai-feedback/{feedback['id']}")
            assert detail.status_code == 200
            assert detail.json()["ticket_id"] == ticket["id"]
    finally:
        app.dependency_overrides.clear()
        clean(task_id)


def test_feedback_reason_validation_and_login_required():
    task_id = "feedback-validation-test"
    clean(task_id)
    make_task(task_id)
    with TestClient(app) as client:
        assert client.get("/api/ai-feedback", params={"task_id": task_id}).status_code == 401
        assert client.put("/api/ai-feedback", json={
            "task_id": task_id, "target_type": "summary", "vote": "down",
            "reasons": [], "include_original": False,
        }).status_code == 401
    clean(task_id)


def test_chat_message_id_roundtrip_and_original_lookup():
    task_id = "feedback-chat-test"
    clean(task_id)
    task = make_task(task_id)
    message_id = run(save_chat_message(task_id, "assistant", "可信 AI 回答", {"prompt_tokens": 10}))
    assert isinstance(message_id, int)
    from chat_store import get_chat_history
    history = run(get_chat_history(task_id))
    assert history[0]["id"] == message_id
    original = run(read_target_original("chat", task, message_id))
    assert original == "可信 AI 回答"
    clean(task_id)


def test_feedback_uid_rate_limit():
    from auth.utils import check_uid_rate, _uid_rate_buckets
    _uid_rate_buckets["ai_feedback"].clear()
    for _ in range(20):
        assert check_uid_rate("ai_feedback", 100001, 20, 86400) is True
    assert check_uid_rate("ai_feedback", 100001, 20, 86400) is False
    _uid_rate_buckets["ai_feedback"].clear()

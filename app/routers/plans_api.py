"""剧情规划板 API：结构化的每章细纲卡（v11）。
写作时上下文引擎优先使用结构化细纲，其次才回退到大纲库文本定位。"""
from fastapi import APIRouter, Body, HTTPException

from ..storage import book_dir, read_json, write_json

router = APIRouter(prefix="/api/books/{book_id}/plans", tags=["plans"])


def _path(book_id: str):
    return book_dir(book_id) / "outlines" / "plans.json"


def load_plans(book_id: str) -> dict:
    """{"章节号(str)": {"title":..,"goal":..,"beats":..,"hook":..,"status":..}}"""
    return read_json(_path(book_id), {})


@router.get("")
def list_plans(book_id: str):
    return {"plans": load_plans(book_id)}


@router.put("/{num}")
def save_plan(book_id: str, num: int, body: dict = Body(...)):
    if num < 1:
        raise HTTPException(400, "章节号无效")
    plans = load_plans(book_id)
    plans[str(num)] = {
        "title": (body.get("title") or "").strip(),
        "goal": (body.get("goal") or "").strip(),
        "beats": (body.get("beats") or "").strip(),
        "hook": (body.get("hook") or "").strip(),
        "status": body.get("status") or "待写",
    }
    write_json(_path(book_id), plans)
    return {"ok": True}


@router.delete("/{num}")
def delete_plan(book_id: str, num: int):
    plans = load_plans(book_id)
    plans.pop(str(num), None)
    write_json(_path(book_id), plans)
    return {"ok": True}

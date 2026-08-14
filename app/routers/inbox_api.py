"""灵感收集箱 API（v19）：随手记灵感，可转为素材或伏笔。"""
import time
import uuid

from fastapi import APIRouter, Body, HTTPException

from ..storage import MATERIAL_CATEGORIES, book_dir, read_json, write_json
from ..services.book_data import get_state, save_material, save_state

router = APIRouter(prefix="/api/books/{book_id}/inbox", tags=["inbox"])


def _path(book_id: str):
    return book_dir(book_id) / "summaries" / "inbox.json"


@router.get("")
def list_notes(book_id: str):
    return {"notes": read_json(_path(book_id), [])}


@router.post("")
def add_note(book_id: str, body: dict = Body(...)):
    text = (body.get("text") or "").strip()
    if not text:
        raise HTTPException(400, "灵感内容为空")
    notes = read_json(_path(book_id), [])
    notes.insert(0, {"id": uuid.uuid4().hex[:8], "text": text,
                     "created": time.strftime("%m-%d %H:%M")})
    write_json(_path(book_id), notes[:200])
    return {"ok": True}


@router.delete("/{nid}")
def delete_note(book_id: str, nid: str):
    notes = read_json(_path(book_id), [])
    write_json(_path(book_id), [n for n in notes if n.get("id") != nid])
    return {"ok": True}


@router.post("/{nid}/to-material")
def to_material(book_id: str, nid: str, body: dict = Body(...)):
    category = body.get("category")
    if category not in MATERIAL_CATEGORIES:
        raise HTTPException(400, f"无效分类，可选：{list(MATERIAL_CATEGORIES)}")
    notes = read_json(_path(book_id), [])
    note = next((n for n in notes if n.get("id") == nid), None)
    if not note:
        raise HTTPException(404, "灵感不存在")
    title = (body.get("title") or "").strip() or f"灵感_{note['created'].replace(' ', '_').replace(':', '')}"
    save_material(book_id, category, title, note["text"])
    write_json(_path(book_id), [n for n in notes if n.get("id") != nid])
    return {"ok": True, "title": title}


@router.post("/{nid}/to-foreshadow")
def to_foreshadow(book_id: str, nid: str):
    notes = read_json(_path(book_id), [])
    note = next((n for n in notes if n.get("id") == nid), None)
    if not note:
        raise HTTPException(404, "灵感不存在")
    state = get_state(book_id)
    state.setdefault("foreshadows", []).append(
        {"text": note["text"][:200], "chapter": state.get("last_chapter") or 0,
         "resolved": False})
    save_state(book_id, state)
    write_json(_path(book_id), [n for n in notes if n.get("id") != nid])
    return {"ok": True}

"""人物关系 API（v18）：关系边的增删查，供关系图谱可视化。"""
import uuid

from fastapi import APIRouter, Body, HTTPException

from ..storage import book_dir, read_json, write_json

router = APIRouter(prefix="/api/books/{book_id}/relations", tags=["relations"])

REL_TYPES = ["盟友", "敌对", "亲情", "爱情", "主从", "师徒", "复杂"]


def _path(book_id: str):
    return book_dir(book_id) / "characters" / "relations.json"


@router.get("")
def list_relations(book_id: str):
    return {"relations": read_json(_path(book_id), []), "types": REL_TYPES}


@router.post("")
def add_relation(book_id: str, body: dict = Body(...)):
    a = (body.get("a") or "").strip()
    b = (body.get("b") or "").strip()
    if not a or not b or a == b:
        raise HTTPException(400, "需要两个不同的人物名")
    rels = read_json(_path(book_id), [])
    rels.append({
        "id": uuid.uuid4().hex[:8],
        "a": a, "b": b,
        "label": (body.get("label") or "").strip(),
        "type": body.get("type") if body.get("type") in REL_TYPES else "复杂",
    })
    write_json(_path(book_id), rels)
    return {"ok": True}


@router.delete("/{rid}")
def delete_relation(book_id: str, rid: str):
    rels = read_json(_path(book_id), [])
    write_json(_path(book_id), [r for r in rels if r.get("id") != rid])
    return {"ok": True}

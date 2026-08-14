"""提示词模板库 API：内置模板 + 用户自定义模板。"""
import uuid

from fastapi import APIRouter, Body, HTTPException

from ..storage import TEMPLATES_DIR, ensure_dirs, read_json, write_json
from ..services.prompts import DEFAULT_TEMPLATES

router = APIRouter(prefix="/api/templates", tags=["templates"])

INDEX_PATH = TEMPLATES_DIR / "templates.json"


def _load() -> list[dict]:
    ensure_dirs()
    data = read_json(INDEX_PATH, None)
    if data is None:
        data = list(DEFAULT_TEMPLATES)
        write_json(INDEX_PATH, data)
    return data


@router.get("")
def list_templates():
    return {"templates": _load()}


@router.post("")
def save_template(body: dict = Body(...)):
    name = (body.get("name") or "").strip()
    system = (body.get("system") or "").strip()
    if not name or not system:
        raise HTTPException(400, "模板名称与内容不能为空")
    templates = _load()
    tid = body.get("id") or ("tpl_" + uuid.uuid4().hex[:8])
    entry = {"id": tid, "name": name,
             "category": body.get("category") or "自定义",
             "system": system, "note": body.get("note") or ""}
    templates = [t for t in templates if t["id"] != tid] + [entry]
    write_json(INDEX_PATH, templates)
    return {"ok": True, "id": tid}


@router.delete("/{tid}")
def delete_template(tid: str):
    templates = [t for t in _load() if t["id"] != tid]
    write_json(INDEX_PATH, templates)
    return {"ok": True}


@router.post("/reset")
def reset_defaults():
    """恢复内置模板（保留自定义模板）。"""
    templates = [t for t in _load() if not t["id"].startswith("tpl_web")
                 and t["id"] not in {d["id"] for d in DEFAULT_TEMPLATES}]
    templates = list(DEFAULT_TEMPLATES) + templates
    write_json(INDEX_PATH, templates)
    return {"ok": True}

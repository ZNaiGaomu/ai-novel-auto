"""素材库 API：世界观 / 人物 / 大纲 / 参考范文 的增删改查与文件上传。"""
from fastapi import APIRouter, Body, File, Form, HTTPException, UploadFile

from ..storage import MATERIAL_CATEGORIES
from ..services.book_data import delete_material, list_materials, save_material

router = APIRouter(prefix="/api/books/{book_id}/materials", tags=["materials"])

MAX_UPLOAD_BYTES = 10 * 1024 * 1024  # 10MB


def _check_category(category: str):
    if category not in MATERIAL_CATEGORIES:
        raise HTTPException(400, f"无效分类：{category}，可选：{list(MATERIAL_CATEGORIES)}")


@router.get("/{category}")
def get_materials(book_id: str, category: str):
    _check_category(category)
    items = list_materials(book_id, category)
    return {"category": category, "name": MATERIAL_CATEGORIES[category], "items": items}


@router.post("/{category}")
def post_material(book_id: str, category: str, body: dict = Body(...)):
    _check_category(category)
    title = (body.get("title") or "").strip()
    text = body.get("text") or ""
    if not title:
        raise HTTPException(400, "素材标题不能为空")
    if not text.strip():
        raise HTTPException(400, "素材内容不能为空")
    if len(text) > 2_000_000:
        raise HTTPException(400, "单条素材超过 200 万字符上限")  # R2
    saved = save_material(book_id, category, title, text,
                          tags=body.get("tags") or [],
                          old_file=body.get("old_file"))
    return {"ok": True, **saved}


@router.delete("/{category}/{file}")
def remove_material(book_id: str, category: str, file: str):
    _check_category(category)
    delete_material(book_id, category, file)
    return {"ok": True}


@router.post("/{category}/upload")
async def upload_material(book_id: str, category: str,
                          file: UploadFile = File(...),
                          title: str = Form("")):
    """上传 TXT/MD 文件入库。"""
    _check_category(category)
    raw = await file.read()
    if len(raw) > MAX_UPLOAD_BYTES:
        raise HTTPException(400, "文件超过 10MB 限制")
    text = None
    for enc in ("utf-8", "gb18030", "utf-16"):
        try:
            text = raw.decode(enc)
            break
        except (UnicodeDecodeError, ValueError):
            continue
    if text is None:
        raise HTTPException(400, "无法识别文件编码（支持 UTF-8 / GBK / UTF-16）")
    name = (title or "").strip() or (file.filename or "上传素材").rsplit(".", 1)[0]
    saved = save_material(book_id, category, name, text)
    return {"ok": True, **saved, "words": len(text)}

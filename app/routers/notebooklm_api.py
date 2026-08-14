"""NotebookLM 桥接 API：
1) 一键导出结构化资料包（供上传到 NotebookLM）
2) 提供精读指令（粘贴到 NotebookLM 聊天框）
3) 导入 NotebookLM 产出的《写作圣经》，自动解析名词表
"""
import re
import time

from fastapi import APIRouter, Body, HTTPException
from fastapi.responses import FileResponse

from ..storage import MATERIAL_CATEGORIES, book_dir, read_json, write_text
from ..services import prompts
from ..services.book_data import (chapter_index, get_bible, get_chapter,
                                  get_glossary, list_materials, save_bible,
                                  save_glossary)

router = APIRouter(prefix="/api/books/{book_id}/notebooklm", tags=["notebooklm"])


@router.get("/instructions")
def instructions(book_id: str):
    return {"instructions": prompts.NBLM_INSTRUCTIONS}


@router.post("/export")
def export_bundle(book_id: str, body: dict = Body(default={})):
    """打包全部素材（可选含已写章节）为一个 Markdown 资料包。"""
    meta = read_json(book_dir(book_id) / "meta.json", {})
    include_chapters = bool(body.get("include_chapters", True))
    max_chapters = int(body.get("max_chapters", 30))

    parts = [f"# 《{meta.get('name', book_id)}》完整资料包",
             f"题材标签：{'、'.join(meta.get('tags', []) or ['无'])}",
             f"简介：{meta.get('intro', '') or '无'}", ""]
    for cat, cname in MATERIAL_CATEGORIES.items():
        items = list_materials(book_id, cat)
        if not items:
            continue
        parts.append(f"\n# ▍{cname}")
        for m in items:
            parts.append(f"\n## {m['title']}\n\n{m['text']}")
    if include_chapters:
        index = sorted(chapter_index(book_id), key=lambda c: c["num"])
        if index:
            parts.append("\n# ▍已写章节")
            for c in index[-max_chapters:]:
                chapter = get_chapter(book_id, c["num"])
                if chapter:
                    parts.append(f"\n## 第{c['num']}章 {c.get('title', '')}\n\n{chapter['text']}")

    content = "\n".join(parts)
    fname = f"NotebookLM资料包_{time.strftime('%Y%m%d_%H%M')}.md"
    out_path = book_dir(book_id) / "notebooklm" / fname
    write_text(out_path, content)
    return {"ok": True, "file": fname, "words": len(content),
            "path": str(out_path), "preview": content[:2000]}


@router.get("/export/{fname}")
def download_bundle(book_id: str, fname: str):
    # R2：文件名消毒 + 目录归属校验，杜绝路径穿越（如 ..%5c..%5cconfig）
    from ..storage import sanitize_name
    safe = sanitize_name(fname)
    folder = (book_dir(book_id) / "notebooklm").resolve()
    path = (folder / safe).resolve()
    if folder not in path.parents and path != folder:
        raise HTTPException(400, "非法文件名")
    if not path.exists():
        raise HTTPException(404, "资料包不存在，请先导出")
    return FileResponse(str(path), filename=fname,
                        media_type="text/markdown; charset=utf-8")


@router.get("/bible")
def read_bible(book_id: str):
    return {"bible": get_bible(book_id)}


@router.put("/bible")
def import_bible(book_id: str, body: dict = Body(...)):
    """粘贴 NotebookLM 产出的《写作圣经》。自动从"专有名词表"章节提取名词。"""
    text = (body.get("text") or "").strip()
    if not text:
        raise HTTPException(400, "内容为空")
    save_bible(book_id, text)

    new_terms = []
    match = re.search(r"专有名词表(.+?)(?=\n#|\Z)", text, re.S)
    if match:
        for line in match.group(1).splitlines():
            line = re.sub(r"^[\s\-\*\d\.、·]+", "", line).strip()
            # 只取词条本身（冒号/括号前的部分）
            term = re.split(r"[：:（(——\-]", line)[0].strip()
            if 1 < len(term) <= 20:
                new_terms.append(term)
    merged = 0
    if new_terms:
        terms = get_glossary(book_id)
        before = len(terms)
        save_glossary(book_id, terms + new_terms)
        merged = len(get_glossary(book_id)) - before
    return {"ok": True, "words": len(text), "terms_merged": merged}

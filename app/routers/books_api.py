"""书籍管理 API：建书、列表、修改、删除、整书导出。"""
import shutil
import time

from fastapi import APIRouter, Body, HTTPException
from fastapi.responses import FileResponse

from ..storage import (book_dir, book_exists, book_meta_path, init_book_dirs,
                       list_book_ids, read_json, sanitize_name, write_json,
                       write_text)
from ..services.book_data import chapter_index, get_chapter, total_words

router = APIRouter(prefix="/api/books", tags=["books"])

BOOK_STATUSES = ["草稿", "连载中", "完结"]


def _meta(book_id: str) -> dict:
    meta = read_json(book_meta_path(book_id), None)
    if meta is None:
        raise HTTPException(404, f"书籍不存在：{book_id}")
    return meta


@router.get("")
def list_books():
    books = []
    for bid in list_book_ids():
        meta = read_json(book_meta_path(bid), {})
        index = chapter_index(bid)
        books.append({
            "id": bid,
            "name": meta.get("name", bid),
            "status": meta.get("status", "草稿"),
            "tags": meta.get("tags", []),
            "intro": meta.get("intro", ""),
            "chapters": len(index),
            # R5：直接用已读到的 index 求和，此前 total_words 会把索引文件再读一遍
            "words": sum(c.get("words", 0) for c in index),
            "target_words": int(meta.get("target_words") or 0),
            "updated": max((c.get("updated", "") for c in index), default=meta.get("created", "")),
        })
    return {"books": books, "statuses": BOOK_STATUSES}


@router.post("")
def create_book(body: dict = Body(...)):
    name = sanitize_name(body.get("name") or "")
    if not name:
        raise HTTPException(400, "书名不能为空")
    if book_exists(name):
        raise HTTPException(400, f"《{name}》已存在")
    init_book_dirs(name)
    meta = {
        "name": name,
        "status": body.get("status") or "草稿",
        "tags": body.get("tags") or [],
        "intro": body.get("intro") or "",
        "target_words": int(body.get("target_words") or 0),
        "created": time.strftime("%Y-%m-%d %H:%M"),
    }
    write_json(book_meta_path(name), meta)
    return {"ok": True, "id": name}


@router.put("/{book_id}")
def update_book(book_id: str, body: dict = Body(...)):
    meta = _meta(book_id)
    new_name = sanitize_name(body.get("name") or meta["name"])
    meta.update({
        "name": new_name,
        "status": body.get("status", meta.get("status", "草稿")),
        "tags": body.get("tags", meta.get("tags", [])),
        "intro": body.get("intro", meta.get("intro", "")),
        "target_words": int(body.get("target_words", meta.get("target_words") or 0) or 0),
    })
    if new_name != book_id:
        target = book_dir(new_name)
        if target.exists():
            raise HTTPException(400, f"《{new_name}》已存在，无法重命名")
        shutil.move(str(book_dir(book_id)), str(target))
        # 二批R3：重命名后同步队列任务归属 + 清 RAG 内存缓存
        from ..services.batch_queue import rename_book_jobs
        from ..services.rag_engine import invalidate_cache
        rename_book_jobs(book_id, new_name)
        invalidate_cache(book_id)
        book_id = new_name
    write_json(book_meta_path(book_id), meta)
    return {"ok": True, "id": book_id}


@router.delete("/{book_id}")
def delete_book(book_id: str, confirm: str = ""):
    _meta(book_id)
    if confirm != book_id:
        raise HTTPException(400, "删除需要确认：confirm 参数必须等于书籍 ID")
    # 不物理删除，移入回收站目录，防误删
    trash = book_dir(book_id).parent / "_回收站"
    trash.mkdir(exist_ok=True)
    target = trash / f"{book_id}_{time.strftime('%Y%m%d%H%M%S')}"
    shutil.move(str(book_dir(book_id)), str(target))
    # 二批R3：删除后取消该书全部未完成队列任务 + 清 RAG 缓存
    from ..services.batch_queue import cancel_book_jobs
    from ..services.rag_engine import invalidate_cache
    cancelled = cancel_book_jobs(book_id)
    invalidate_cache(book_id)
    return {"ok": True, "moved_to": str(target), "cancelled_jobs": cancelled}


@router.get("/{book_id}/export-epub")
def export_epub(book_id: str, start: int = 0, end: int = 0):
    """导出标准 EPUB 电子书（纯本地生成，无外部依赖）。"""
    import html
    import uuid
    import zipfile

    meta = _meta(book_id)
    index = sorted(chapter_index(book_id), key=lambda c: c["num"])
    if start or end:
        index = [c for c in index
                 if (not start or c["num"] >= start) and (not end or c["num"] <= end)]
    if not index:
        raise HTTPException(400, "选定范围内没有章节")

    name = meta.get("name", book_id)
    uid = uuid.uuid4().hex
    out_dir = book_dir(book_id) / "导出"
    out_dir.mkdir(exist_ok=True)
    fname = f"{name}_{time.strftime('%Y%m%d_%H%M')}.epub"
    out_path = out_dir / fname

    def xhtml(title: str, body_paras: list[str]) -> str:
        paras = "\n".join(f"<p>{html.escape(p)}</p>" for p in body_paras if p.strip())
        return ('<?xml version="1.0" encoding="utf-8"?>\n'
                '<!DOCTYPE html>\n'
                '<html xmlns="http://www.w3.org/1999/xhtml"><head>'
                f'<title>{html.escape(title)}</title>'
                '<link rel="stylesheet" type="text/css" href="style.css"/></head>'
                f'<body><h2>{html.escape(title)}</h2>\n{paras}</body></html>')

    css = ("body{font-family:serif;line-height:1.9;margin:1em;}"
           "h2{text-align:center;margin:1.5em 0;}p{text-indent:2em;margin:0.4em 0;}")

    manifest, spine, navpoints = [], [], []
    files: list[tuple[str, str]] = []
    for i, c in enumerate(index, 1):
        ch = get_chapter(book_id, c["num"])
        if not ch:
            continue
        title = ch.get("title") or f"第{c['num']}章"
        fid = f"ch{i:04d}"
        files.append((f"{fid}.xhtml", xhtml(title, ch["text"].split("\n"))))
        manifest.append(f'<item id="{fid}" href="{fid}.xhtml" media-type="application/xhtml+xml"/>')
        spine.append(f'<itemref idref="{fid}"/>')
        navpoints.append(
            f'<navPoint id="np{i}" playOrder="{i}"><navLabel><text>{html.escape(title)}</text></navLabel>'
            f'<content src="{fid}.xhtml"/></navPoint>')

    opf = ('<?xml version="1.0" encoding="utf-8"?>\n'
           '<package xmlns="http://www.idpf.org/2007/opf" unique-identifier="uid" version="2.0">'
           '<metadata xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:opf="http://www.idpf.org/2007/opf">'
           f'<dc:title>{html.escape(name)}</dc:title><dc:language>zh-CN</dc:language>'
           f'<dc:identifier id="uid">urn:uuid:{uid}</dc:identifier>'
           f'<dc:description>{html.escape(meta.get("intro", ""))}</dc:description></metadata>'
           f'<manifest><item id="ncx" href="toc.ncx" media-type="application/x-dtbncx+xml"/>'
           f'<item id="css" href="style.css" media-type="text/css"/>{"".join(manifest)}</manifest>'
           f'<spine toc="ncx">{"".join(spine)}</spine></package>')
    ncx = ('<?xml version="1.0" encoding="utf-8"?>\n'
           '<ncx xmlns="http://www.daisy.org/z3986/2005/ncx/" version="2005-1">'
           f'<head><meta name="dtb:uid" content="urn:uuid:{uid}"/></head>'
           f'<docTitle><text>{html.escape(name)}</text></docTitle>'
           f'<navMap>{"".join(navpoints)}</navMap></ncx>')
    container = ('<?xml version="1.0" encoding="utf-8"?>\n'
                 '<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">'
                 '<rootfiles><rootfile full-path="OEBPS/content.opf" '
                 'media-type="application/oebps-package+xml"/></rootfiles></container>')

    with zipfile.ZipFile(out_path, "w") as zf:
        zf.writestr("mimetype", "application/epub+zip",
                    compress_type=zipfile.ZIP_STORED)
        zf.writestr("META-INF/container.xml", container,
                    compress_type=zipfile.ZIP_DEFLATED)
        zf.writestr("OEBPS/content.opf", opf, compress_type=zipfile.ZIP_DEFLATED)
        zf.writestr("OEBPS/toc.ncx", ncx, compress_type=zipfile.ZIP_DEFLATED)
        zf.writestr("OEBPS/style.css", css, compress_type=zipfile.ZIP_DEFLATED)
        for fn, content in files:
            zf.writestr(f"OEBPS/{fn}", content, compress_type=zipfile.ZIP_DEFLATED)
    return FileResponse(str(out_path), filename=fname,
                        media_type="application/epub+zip")


@router.get("/{book_id}/sensitive-scan")
def sensitive_scan(book_id: str):
    """全书敏感词扫描：逐章统计命中（词表在配置中心维护）。"""
    from ..services.sensitive import get_words
    _meta(book_id)
    words = get_words()
    if not words:
        return {"words_configured": 0, "hits": []}
    hits = []
    for c in sorted(chapter_index(book_id), key=lambda x: x["num"]):
        ch = get_chapter(book_id, c["num"])
        if not ch:
            continue
        for w in words:
            count = ch["text"].count(w)
            if count:
                hits.append({"num": c["num"], "title": c.get("title", ""),
                             "word": w, "count": count})
    return {"words_configured": len(words), "hits": hits}


@router.get("/{book_id}/search")
def search_book(book_id: str, q: str = ""):
    """全书搜索：素材（全部分类）+ 章节正文，返回带片段的命中列表。"""
    from ..storage import MATERIAL_CATEGORIES
    from ..services.book_data import list_materials
    _meta(book_id)
    q = (q or "").strip()
    if len(q) < 2:
        raise HTTPException(400, "关键词至少 2 个字")

    def snippet(text: str, pos: int, width: int = 60) -> str:
        start = max(0, pos - width // 2)
        return ("…" if start else "") + text[start:start + width] + "…"

    hits = []
    for cat, cname in MATERIAL_CATEGORIES.items():
        for m in list_materials(book_id, cat):
            pos = m["text"].find(q)
            if pos >= 0:
                hits.append({"kind": "material", "category": cat, "cat_name": cname,
                             "title": m["title"], "file": m["file"],
                             "count": m["text"].count(q),
                             "snippet": snippet(m["text"], pos)})
    for c in chapter_index(book_id):
        chapter = get_chapter(book_id, c["num"])
        if not chapter:
            continue
        pos = chapter["text"].find(q)
        if pos >= 0:
            hits.append({"kind": "chapter", "num": c["num"],
                         "title": c.get("title", f"第{c['num']}章"),
                         "count": chapter["text"].count(q),
                         "snippet": snippet(chapter["text"], pos)})
    hits.sort(key=lambda h: h["count"], reverse=True)
    return {"query": q, "hits": hits[:50]}


@router.get("/{book_id}/export")
def export_book(book_id: str, fmt: str = "txt", start: int = 0, end: int = 0):
    """导出整书或章节范围（start/end 为章节号，0 表示不限）。"""
    meta = _meta(book_id)
    index = chapter_index(book_id)
    if start or end:
        index = [c for c in index
                 if (not start or c["num"] >= start) and (not end or c["num"] <= end)]
    if not index:
        raise HTTPException(400, "选定范围内没有章节")
    parts = [meta.get("name", book_id), ""]
    if meta.get("intro"):
        parts += ["简介：" + meta["intro"], ""]
    for c in sorted(index, key=lambda x: x["num"]):
        chapter = get_chapter(book_id, c["num"])
        if not chapter:
            continue
        raw_title = (c.get("title") or "").strip()
        # 标题已带"第N章"前缀时不再重复拼接
        if raw_title.startswith(f"第{c['num']}章"):
            title = raw_title
        else:
            title = f"第{c['num']}章 {raw_title}".strip()
        if fmt == "md":
            parts += [f"## {title}", "", chapter["text"], ""]
        else:
            parts += [title, "", chapter["text"], ""]
    ext = "md" if fmt == "md" else "txt"
    out_dir = book_dir(book_id) / "导出"
    out_dir.mkdir(exist_ok=True)
    range_tag = f"_第{start or index[0]['num']}-{end or index[-1]['num']}章" if (start or end) else ""
    fname = f"{meta.get('name', book_id)}{range_tag}_{time.strftime('%Y%m%d_%H%M')}.{ext}"
    out_path = out_dir / fname
    write_text(out_path, "\n".join(parts))
    return FileResponse(str(out_path), filename=fname,
                        media_type="text/plain; charset=utf-8")

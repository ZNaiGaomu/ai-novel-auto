"""维护 API：一键备份（整书/全站 zip）、数据体检与修复、生成历史日志。"""
import time
import zipfile
from pathlib import Path

from fastapi import APIRouter, HTTPException
from fastapi.responses import FileResponse

from ..storage import (BOOKS_DIR, DATA_DIR, book_dir, book_meta_path,
                       chapter_index_path, list_book_ids, read_json,
                       read_text, write_json)
from ..services.genlog import recent

router = APIRouter(prefix="/api/maintenance", tags=["maintenance"])

BACKUP_DIR = DATA_DIR / "backups"


def _zip_dir(src: Path, dest: Path, exclude_prefixes: tuple = ()):
    dest.parent.mkdir(parents=True, exist_ok=True)
    with zipfile.ZipFile(dest, "w", zipfile.ZIP_DEFLATED) as zf:
        for f in src.rglob("*"):
            if not f.is_file():
                continue
            rel = f.relative_to(src)
            if any(str(rel).startswith(p) for p in exclude_prefixes):
                continue
            zf.write(f, rel)


@router.get("/backup/book/{book_id}")
def backup_book(book_id: str):
    root = book_dir(book_id)
    if not (root / "meta.json").exists():
        raise HTTPException(404, "书籍不存在")
    stamp = time.strftime("%Y%m%d_%H%M%S")
    fname = f"{book_id}_备份_{stamp}.zip"
    dest = BACKUP_DIR / fname
    _zip_dir(root, dest)
    return FileResponse(str(dest), filename=fname, media_type="application/zip")


@router.get("/backup/all")
def backup_all():
    stamp = time.strftime("%Y%m%d_%H%M%S")
    fname = f"全站数据备份_{stamp}.zip"
    dest = BACKUP_DIR / fname
    _zip_dir(DATA_DIR, dest, exclude_prefixes=("backups",))
    return FileResponse(str(dest), filename=fname, media_type="application/zip")


@router.get("/check")
def check_data():
    """数据体检：章节索引与文件互查、素材索引与文件互查。"""
    issues = []
    for bid in list_book_ids():
        root = book_dir(bid)
        index = read_json(chapter_index_path(bid), [])
        idx_nums = {c["num"] for c in index}
        files = {int(f.stem) for f in (root / "chapters").glob("[0-9]*.txt")
                 if f.stem.isdigit()}
        for n in sorted(files - idx_nums):
            issues.append({"book": bid, "type": "章节文件未入索引",
                           "detail": f"第 {n} 章文件存在但索引缺失", "fixable": True})
        for n in sorted(idx_nums - files):
            issues.append({"book": bid, "type": "索引指向缺失文件",
                           "detail": f"索引中的第 {n} 章文件不存在", "fixable": True})
        for cat in ("worldview", "characters", "outlines", "references"):
            folder = root / cat
            if not folder.exists():
                continue
            midx = read_json(folder / "index.json", {})
            mfiles = {f.name for f in folder.glob("*.md")}
            for name in set(midx) - mfiles:
                issues.append({"book": bid, "type": "素材索引残留",
                               "detail": f"{cat}/{name} 已删除但索引残留", "fixable": True})
    return {"issues": issues, "healthy": not issues}


@router.post("/repair")
def repair_data():
    """自动修复：按实际文件重建章节索引、清理素材索引残留。"""
    fixed = 0
    for bid in list_book_ids():
        root = book_dir(bid)
        index = read_json(chapter_index_path(bid), [])
        by_num = {c["num"]: c for c in index}
        rebuilt = []
        for f in sorted((root / "chapters").glob("[0-9]*.txt")):
            if not f.stem.isdigit():
                continue
            num = int(f.stem)
            text = read_text(f)
            old = by_num.get(num, {})
            entry = {"num": num,
                     "title": old.get("title") or f"第{num}章",
                     "words": len(text),
                     "updated": old.get("updated") or time.strftime("%Y-%m-%d %H:%M")}
            rebuilt.append(entry)
        if [c["num"] for c in rebuilt] != sorted(by_num):
            fixed += 1
        write_json(chapter_index_path(bid), rebuilt)
        for cat in ("worldview", "characters", "outlines", "references"):
            folder = root / cat
            if not folder.exists():
                continue
            midx = read_json(folder / "index.json", {})
            mfiles = {f.name for f in folder.glob("*.md")}
            cleaned = {k: v for k, v in midx.items() if k in mfiles}
            if len(cleaned) != len(midx):
                fixed += 1
                write_json(folder / "index.json", cleaned)
    return {"ok": True, "fixed": fixed}


@router.get("/genlog")
def genlog(limit: int = 50):
    return {"log": recent(limit)}

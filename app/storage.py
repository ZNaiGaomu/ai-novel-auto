"""文件存储层：所有数据落在本地 data/ 目录，人类可直接翻阅。
稳定性迭代R1：按路径加写锁 + 唯一临时文件名，消除并发写竞态；
损坏 JSON 自动留痕备份后降级，不静默丢数据。"""
import json
import os
import re
import shutil
import sys
import threading
import time
from contextlib import contextmanager
from pathlib import Path

_locks_guard = threading.Lock()
_path_locks: dict = {}


def _lock_for(path: Path) -> threading.RLock:
    """可重入锁：上层已持有 path_lock 时内部 write_json 再取同锁不死锁。
    二批R4：锁表超过 8192 条时清理空闲锁，长跑不无界增长。"""
    key = str(path).lower()
    with _locks_guard:
        lock = _path_locks.get(key)
        if lock is None:
            if len(_path_locks) > 8192:
                for k in list(_path_locks):
                    old = _path_locks[k]
                    if old.acquire(blocking=False):   # 拿得到 → 空闲，可安全回收
                        old.release()
                        del _path_locks[k]
            lock = threading.RLock()
            _path_locks[key] = lock
        return lock


@contextmanager
def path_lock(path: Path):
    """跨"读-改-写"整段持锁（如章节索引更新），供上层调用。"""
    lock = _lock_for(path)
    lock.acquire()
    try:
        yield
    finally:
        lock.release()

# 迭代三：打包兼容 —— PyInstaller 单 EXE 运行时，数据目录跟随 exe 所在目录
if getattr(sys, "frozen", False):
    BASE_DIR = Path(sys.executable).resolve().parent
else:
    BASE_DIR = Path(__file__).resolve().parent.parent
DATA_DIR = BASE_DIR / "data"
CONFIG_DIR = DATA_DIR / "config"
BOOKS_DIR = DATA_DIR / "books"
TEMPLATES_DIR = DATA_DIR / "templates"

# 每本书内部的素材分类目录
MATERIAL_CATEGORIES = {
    "worldview": "世界观设定",
    "characters": "人物库",
    "outlines": "剧情大纲",
    "references": "参考范文",
}


def ensure_dirs() -> None:
    for d in (DATA_DIR, CONFIG_DIR, BOOKS_DIR, TEMPLATES_DIR):
        d.mkdir(parents=True, exist_ok=True)


def sanitize_name(name: str) -> str:
    """转成 Windows 安全的文件/目录名。"""
    cleaned = re.sub(r'[\\/:*?"<>|\r\n\t]', "_", (name or "").strip())
    cleaned = cleaned.strip(". ")
    return cleaned[:80] or f"未命名_{int(time.time())}"


def read_json(path: Path, default):
    try:
        if path.exists():
            return json.loads(path.read_text(encoding="utf-8"))
    except json.JSONDecodeError:
        # R1：损坏文件留痕备份（一份），避免后续写入静默覆盖唯一现场
        try:
            corrupt = path.with_suffix(path.suffix + ".corrupt")
            if not corrupt.exists():
                shutil.copy2(path, corrupt)
        except OSError:
            pass
    except OSError:
        pass
    return default


def write_json(path: Path, data) -> None:
    """原子写入 + 路径级写锁（R1：唯一临时名，防并发写互踩）。"""
    path.parent.mkdir(parents=True, exist_ok=True)
    payload = json.dumps(data, ensure_ascii=False, indent=2)
    with path_lock(path):
        tmp = path.with_suffix(f"{path.suffix}.{os.getpid()}.{threading.get_ident()}.tmp")
        tmp.write_text(payload, encoding="utf-8")
        tmp.replace(path)


def read_text(path: Path, default: str = "") -> str:
    try:
        if path.exists():
            return path.read_text(encoding="utf-8", errors="replace")
    except OSError:
        pass
    return default


def write_text(path: Path, text: str) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    with path_lock(path):
        tmp = path.with_suffix(f"{path.suffix}.{os.getpid()}.{threading.get_ident()}.tmp")
        tmp.write_text(text, encoding="utf-8")
        tmp.replace(path)


# ---------------- 书籍目录 ----------------

def book_dir(book_id: str) -> Path:
    safe = sanitize_name(book_id)
    return BOOKS_DIR / safe


def book_exists(book_id: str) -> bool:
    return (book_dir(book_id) / "meta.json").exists()


def init_book_dirs(book_id: str) -> Path:
    root = book_dir(book_id)
    for sub in ("chapters", "chapters/history", "summaries", "notebooklm", "rag", "导出"):
        (root / sub).mkdir(parents=True, exist_ok=True)
    for key in MATERIAL_CATEGORIES:
        (root / key).mkdir(parents=True, exist_ok=True)
    return root


def list_book_ids() -> list[str]:
    ensure_dirs()
    result = []
    for d in sorted(BOOKS_DIR.iterdir()):
        if d.is_dir() and (d / "meta.json").exists():
            result.append(d.name)
    return result


def book_meta_path(book_id: str) -> Path:
    return book_dir(book_id) / "meta.json"


def backup_chapter(book_id: str, num: int) -> None:
    """保存前把旧版本备份到 history。"""
    src = chapter_path(book_id, num)
    if not src.exists():
        return
    hist_dir = book_dir(book_id) / "chapters" / "history" / f"{num:04d}"
    hist_dir.mkdir(parents=True, exist_ok=True)
    stamp = time.strftime("%Y%m%d-%H%M%S")
    shutil.copy2(src, hist_dir / f"{stamp}.txt")


def chapter_path(book_id: str, num: int) -> Path:
    return book_dir(book_id) / "chapters" / f"{num:04d}.txt"


def chapter_index_path(book_id: str) -> Path:
    return book_dir(book_id) / "chapters" / "index.json"

"""生成历史日志：每次 AI 生成留档（时间/模式/书/字数/模型/耗时），最多保留 500 条。"""
import threading
import time

from ..storage import CONFIG_DIR, read_json, write_json

LOG_PATH = CONFIG_DIR / "genlog.json"
_lock = threading.Lock()

MODE_NAMES = {
    "chapter": "续写章节", "full_outline": "全书大纲", "volume_outline": "分卷细纲",
    "polish": "润色", "expand": "扩写", "shrink": "缩写", "rewrite": "改写",
    "title": "起标题", "batch_chapter": "批量章节", "summary": "摘要归档",
    "naming": "起名助手", "snippet_tool": "片段加工", "continue_snippet": "光标续写",
}


def record(mode: str, book_id: str | None, words: int,
           profile: str = "", seconds: float = 0, ok: bool = True, note: str = ""):
    with _lock:
        log = read_json(LOG_PATH, [])
        log.append({
            "time": time.strftime("%Y-%m-%d %H:%M:%S"),
            "mode": mode,
            "mode_name": MODE_NAMES.get(mode, mode),
            "book": book_id or "",
            "words": int(words),
            "profile": profile,
            "seconds": round(seconds, 1),
            "ok": bool(ok),
            "note": note[:200],
        })
        write_json(LOG_PATH, log[-500:])


def recent(limit: int = 50) -> list[dict]:
    log = read_json(LOG_PATH, [])
    return list(reversed(log[-limit:]))

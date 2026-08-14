"""批量生成队列：排队自动写多章，支持暂停/恢复/取消、断点续跑（队列落盘）。"""
import asyncio
import time
import traceback
import uuid

from ..ai_client import chat
from ..config_store import load_config
from ..storage import CONFIG_DIR, read_json, write_json
from .book_data import save_chapter
from .context_engine import build_chapter_context
from .summarizer import summarize_chapter
from .validator import validate_text

QUEUE_PATH = CONFIG_DIR / "queue.json"

_state = {"jobs": [], "paused": False, "loaded": False}
_worker_task = None
_wake = asyncio.Event()
_loop = None  # R3：记录事件循环，供线程池里的 API 安全唤醒


def _wake_safe():
    """R3 修复：asyncio.Event 非线程安全，API 端点跑在线程池，
    直接 _wake.set() 可能唤醒失效导致任务最多迟滞 5 秒或丢唤醒。"""
    if _loop and _loop.is_running():
        _loop.call_soon_threadsafe(_wake.set)
    else:
        _wake.set()
# R1：API 端点跑在线程池、worker 跑在事件循环线程，_state 需要互斥保护
import threading as _threading
_qlock = _threading.RLock()


def _load():
    if not _state["loaded"]:
        saved = read_json(QUEUE_PATH, {"jobs": [], "paused": False})
        _state["jobs"] = saved.get("jobs", [])
        _state["paused"] = bool(saved.get("paused", False))
        # 上次程序退出时正在运行的任务重置为待处理（断点续跑）
        for j in _state["jobs"]:
            if j.get("status") == "running":
                j["status"] = "pending"
        _state["loaded"] = True


def _persist():
    # 二批R4：已完结任务只保留最近 200 条，队列文件长跑不无界膨胀
    finished = [j for j in _state["jobs"] if j["status"] in ("done", "cancelled", "error")]
    if len(finished) > 200:
        drop = set(id(j) for j in finished[:len(finished) - 200])
        _state["jobs"] = [j for j in _state["jobs"] if id(j) not in drop]
    write_json(QUEUE_PATH, {"jobs": _state["jobs"], "paused": _state["paused"]})


def list_jobs() -> dict:
    with _qlock:
        _load()
        import copy
        return {"paused": _state["paused"], "jobs": copy.deepcopy(_state["jobs"])}


def add_chapter_jobs(book_id: str, start_num: int, count: int,
                     direction: str, target_words: int,
                     template_system: str | None) -> list[dict]:
    with _qlock:
        _load()
        # 二批R1修复：同书同章已有待处理/进行中任务时跳过，双击/重复提交不再产生重复任务
        occupied = {(j["book_id"], j["num"]) for j in _state["jobs"]
                    if j["status"] in ("pending", "running")}
    created = []
    for i in range(count):
        if (book_id, start_num + i) in occupied:
            continue
        job = {
            "id": uuid.uuid4().hex[:8],
            "type": "chapter",
            "book_id": book_id,
            "num": start_num + i,
            "direction": direction if i == 0 else "",
            "target_words": target_words,
            "template_system": template_system,
            "status": "pending",
            "words": 0,
            "error": "",
            "created": time.strftime("%m-%d %H:%M"),
        }
        with _qlock:
            _state["jobs"].append(job)
        created.append(job)
    with _qlock:
        _persist()
    _wake_safe()
    return created


def set_paused(paused: bool):
    with _qlock:
        _load()
        _state["paused"] = paused
        _persist()
    if not paused:
        _wake_safe()


def cancel_job(job_id: str) -> bool:
  with _qlock:
    _load()
    for j in _state["jobs"]:
        if j["id"] == job_id and j["status"] in ("pending", "error"):
            j["status"] = "cancelled"
            _persist()
            return True
    return False


def rename_book_jobs(old_id: str, new_id: str) -> int:
    """二批R3：书籍重命名后同步队列任务归属，防止任务写进旧名"幽灵书"目录。"""
    with _qlock:
        _load()
        n = 0
        for j in _state["jobs"]:
            if j.get("book_id") == old_id:
                j["book_id"] = new_id
                n += 1
        if n:
            _persist()
        return n


def cancel_book_jobs(book_id: str) -> int:
    """二批R3：书籍删除（入回收站）后取消其全部未完成任务。"""
    with _qlock:
        _load()
        n = 0
        for j in _state["jobs"]:
            if j.get("book_id") == book_id and j["status"] in ("pending", "error"):
                j["status"] = "cancelled"
                n += 1
        if n:
            _persist()
        return n


def clear_finished():
    with _qlock:
        _load()
        _state["jobs"] = [j for j in _state["jobs"]
                          if j["status"] in ("pending", "running")]
        _persist()


async def _run_job(job: dict):
    cfg = load_config()
    batch_cfg = cfg.get("batch", {})
    # 迭代二：断点精准恢复 —— 上次异常退出时该章若已生成大半，直接认领不重写
    from .book_data import get_chapter
    existing = get_chapter(job["book_id"], job["num"])
    target = int(job.get("target_words") or 3000)
    if existing and len(existing.get("text") or "") >= target * 0.6:
        job["words"] = len(existing["text"])
        job["error"] = "（断点恢复：该章已存在，跳过重写）"
        if batch_cfg.get("auto_summary", True):
            try:
                await summarize_chapter(job["book_id"], job["num"])
            except Exception as e:
                from ..applog import log_warn
                log_warn(f"断点恢复章节摘要失败 {job['book_id']} 第{job['num']}章: {e}")
        return
    ctx = await build_chapter_context(
        job["book_id"], job["num"], "", job.get("direction", ""),
        int(job.get("target_words") or 3000), job.get("template_system"))
    text, _usage = await chat("writing", ctx["system"],
                              [{"role": "user", "content": ctx["user"]}],
                              book_id=job["book_id"])
    if not text.strip():
        raise RuntimeError("模型返回空内容")
    save_chapter(job["book_id"], job["num"], f"第{job['num']}章", text)
    job["words"] = len(text)
    # v14：链式自动润色（原始稿已保存，润色稿覆盖保存，历史版本保留原始稿）
    if batch_cfg.get("auto_polish", False):
        try:
            from . import prompts
            polished, _u = await chat(
                "polish", prompts.POLISH_SYSTEM,
                [{"role": "user", "content": prompts.polish_prompt(text, "")}],
                book_id=job["book_id"])
            if polished.strip() and len(polished) > len(text) * 0.5:
                save_chapter(job["book_id"], job["num"], f"第{job['num']}章", polished)
                job["words"] = len(polished)
                job["polished"] = True
        except Exception as e:
            job["error"] = (job.get("error") or "") + f"（润色失败，保留原始稿：{e}）"
    if batch_cfg.get("auto_summary", True):
        try:
            await summarize_chapter(job["book_id"], job["num"])
        except Exception as e:
            job["error"] = f"（章节已保存，摘要失败：{e}）"
    if batch_cfg.get("auto_validate", False):
        try:
            result = await validate_text(job["book_id"], text)
            if not result.get("pass", True):
                issues = "；".join(i.get("desc", "") for i in result.get("issues", [])[:3])
                job["error"] = (job.get("error") or "") + f"（校验提示：{issues}）"
        except Exception as e:
            from ..applog import log_warn
            log_warn(f"批量校验失败 {job['book_id']} 第{job['num']}章: {e}")


async def _worker_loop():
    while True:
        with _qlock:
            _load()
            job = None
            if not _state["paused"]:
                job = next((j for j in _state["jobs"] if j["status"] == "pending"), None)
        if not job:
            _wake.clear()
            try:
                await asyncio.wait_for(_wake.wait(), timeout=5)
            except asyncio.TimeoutError:
                pass
            continue
        with _qlock:
            job["status"] = "running"
            job["started_at"] = time.time()
            _persist()
        try:
            await _run_job(job)
            job["status"] = "done"
            job["elapsed"] = round(time.time() - job.get("started_at", time.time()))
            from .genlog import record as _glog
            _glog("batch_chapter", job.get("book_id"), job.get("words", 0),
                  seconds=job["elapsed"], ok=True,
                  note=f"第{job.get('num')}章")
        except Exception as e:
            traceback.print_exc()
            from ..applog import log_error
            log_error(f"批量任务失败 {job.get('book_id')} 第{job.get('num')}章: {e}")
            job["status"] = "error"
            job["error"] = str(e)[:500]
        with _qlock:
            _persist()
        pause = load_config().get("batch", {}).get("pause_between_sec", 3)
        await asyncio.sleep(max(0, float(pause)))


def start_worker():
    global _worker_task, _loop
    _loop = asyncio.get_event_loop()
    if _worker_task is None or _worker_task.done():
        _worker_task = _loop.create_task(_worker_loop())

"""批量生成队列 API。"""
from fastapi import APIRouter, Body, HTTPException

from ..services import batch_queue
from ..services.book_data import next_chapter_num

router = APIRouter(prefix="/api/queue", tags=["queue"])


@router.get("")
def list_queue():
    return batch_queue.list_jobs()


@router.post("/add")
def add_jobs(body: dict = Body(...)):
    book_id = body.get("book_id")
    if not book_id:
        raise HTTPException(400, "请先选择书籍")
    from ..storage import book_exists
    if not book_exists(book_id):
        raise HTTPException(404, f"书籍不存在：{book_id}")  # R2：防对已删书排任务空转
    count = int(body.get("count") or 1)
    if not 1 <= count <= 50:
        raise HTTPException(400, "单次排队数量需在 1-50 之间")
    start = int(body.get("start_num") or 0) or next_chapter_num(book_id)
    template = body.get("template") or {}
    jobs = batch_queue.add_chapter_jobs(
        book_id, start, count,
        body.get("direction") or "",
        int(body.get("target_words") or 3000),
        template.get("system"))
    return {"ok": True, "added": len(jobs), "start_num": start}


@router.post("/pause")
def pause():
    batch_queue.set_paused(True)
    return {"ok": True}


@router.post("/resume")
def resume():
    batch_queue.set_paused(False)
    return {"ok": True}


@router.delete("/finished")
def clear_finished():
    batch_queue.clear_finished()
    return {"ok": True}


@router.delete("/{job_id}")
def cancel(job_id: str):
    if not batch_queue.cancel_job(job_id):
        raise HTTPException(400, "任务无法取消（可能正在运行或已完成）")
    return {"ok": True}

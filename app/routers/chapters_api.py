"""章节 API：读写、历史版本、摘要归档、校验、敏感词、状态机、名词表。"""
from fastapi import APIRouter, Body, HTTPException

from ..ai_client import AIError
from ..services.book_data import (chapter_history, chapter_index,
                                  delete_chapter, get_chapter, get_glossary,
                                  get_state, get_summaries,
                                  read_history_version, save_chapter,
                                  save_glossary, save_state)
from ..services.sensitive import check_text, filter_text
from ..services.summarizer import summarize_chapter
from ..services.validator import validate_text

router = APIRouter(prefix="/api/books/{book_id}", tags=["chapters"])


@router.get("/chapters")
def list_chapters(book_id: str):
    return {"chapters": sorted(chapter_index(book_id), key=lambda c: c["num"])}


@router.get("/chapters/{num}")
def read_chapter(book_id: str, num: int):
    chapter = get_chapter(book_id, num)
    if not chapter:
        raise HTTPException(404, f"第 {num} 章不存在")
    summaries = get_summaries(book_id)
    return {"chapter": chapter, "summary": summaries.get(str(num))}


@router.put("/chapters/{num}")
def write_chapter(book_id: str, num: int, body: dict = Body(...)):
    # R2：边界校验 —— 章节号与正文长度设合理上限，防误操作与恶意超载
    if not 1 <= num <= 5000:
        raise HTTPException(400, "章节号需在 1-5000 之间")
    text = body.get("text") or ""
    if len(text) > 500_000:
        raise HTTPException(400, "单章超过 50 万字符上限，请拆分")
    if not text.strip():
        raise HTTPException(400, "章节内容不能为空")
    entry = save_chapter(book_id, num, body.get("title") or f"第{num}章", text)
    return {"ok": True, "chapter": entry}


@router.delete("/chapters/{num}")
def remove_chapter(book_id: str, num: int):
    delete_chapter(book_id, num)
    return {"ok": True}


@router.get("/chapters/{num}/history")
def history(book_id: str, num: int):
    return {"versions": chapter_history(book_id, num)}


@router.get("/chapters/{num}/history/{fname}")
def history_content(book_id: str, num: int, fname: str):
    text = read_history_version(book_id, num, fname)
    if not text:
        raise HTTPException(404, "历史版本不存在或为空")
    return {"text": text}


@router.post("/chapters/{num}/summarize")
async def summarize(book_id: str, num: int):
    try:
        data = await summarize_chapter(book_id, num)
        return {"ok": True, "summary": data}
    except (AIError, ValueError) as e:
        raise HTTPException(400, str(e))


@router.post("/validate")
async def validate(book_id: str, body: dict = Body(...)):
    text = body.get("text") or ""
    if not text.strip():
        raise HTTPException(400, "待校验文本为空")
    try:
        result = await validate_text(book_id, text)
        return {"ok": True, **result}
    except AIError as e:
        raise HTTPException(400, str(e))


@router.post("/humanize")
def humanize_text(book_id: str, body: dict = Body(...)):
    """迭代三：本地拟人化 —— 句式波动/自然断句/套话替换，不改剧情、不耗 token。"""
    from ..services.humanize import humanize
    text = body.get("text") or ""
    if not text.strip():
        raise HTTPException(400, "文本为空")
    return {"ok": True, "text": humanize(text)}


@router.post("/sensitive")
def sensitive(book_id: str, body: dict = Body(...)):
    text = body.get("text") or ""
    hits = check_text(text)
    result = {"hits": hits}
    if body.get("filter"):
        result["filtered"] = filter_text(text)
    return result


@router.get("/state")
def read_state(book_id: str):
    return {"state": get_state(book_id), "glossary": get_glossary(book_id),
            "summaries": get_summaries(book_id)}


@router.put("/state")
def write_state(book_id: str, body: dict = Body(...)):
    if "state" in body and isinstance(body["state"], dict):
        save_state(book_id, body["state"])
    if "glossary" in body and isinstance(body["glossary"], list):
        save_glossary(book_id, [str(t) for t in body["glossary"]])
    return {"ok": True}

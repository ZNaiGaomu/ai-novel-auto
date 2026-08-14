"""RAG API：索引重建、状态查询、检索测试。"""
from fastapi import APIRouter, Body, HTTPException

from ..ai_client import AIError
from ..services import rag_engine

router = APIRouter(prefix="/api/books/{book_id}/rag", tags=["rag"])


@router.get("")
def info(book_id: str):
    return rag_engine.index_info(book_id)


@router.post("/rebuild")
async def rebuild(book_id: str):
    try:
        result = await rag_engine.build_index(book_id)
        return {"ok": True, **result}
    except AIError as e:
        raise HTTPException(400, str(e))


@router.post("/search")
async def search(book_id: str, body: dict = Body(...)):
    query = (body.get("query") or "").strip()
    if not query:
        raise HTTPException(400, "查询内容为空")
    hits = await rag_engine.search(book_id, query, top_k=body.get("top_k"))
    return {"hits": hits}

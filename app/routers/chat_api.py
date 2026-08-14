"""头脑风暴 API（v12）：与 AI 多轮对话讨论剧情，可携带本书资料上下文。"""
import json

from fastapi import APIRouter, Body
from fastapi.responses import StreamingResponse

from ..ai_client import AIError, chat_stream
from ..storage import book_dir, read_json
from ..services.book_data import get_bible, get_glossary, get_state, list_materials

router = APIRouter(prefix="/api/chat", tags=["chat"])

BRAINSTORM_SYSTEM = """你是一位经验丰富的小说策划编辑，正在和作者头脑风暴。
你的风格：直说观点、给具体可落地的方案（而非空泛建议）、主动指出剧情隐患、
一次给 2-3 个可选方向并分析利弊。回答用中文，简洁分段。"""


def _book_context(book_id: str) -> str:
    """压缩的本书资料包，供讨论时参考。"""
    meta = read_json(book_dir(book_id) / "meta.json", {})
    parts = [f"《{meta.get('name', book_id)}》 题材：{'、'.join(meta.get('tags', []))}",
             f"简介：{meta.get('intro', '')}"]
    bible = get_bible(book_id)
    if bible:
        parts.append("【写作圣经节选】\n" + bible[:2000])
    state = get_state(book_id)
    if state.get("characters"):
        parts.append("【人物当前状态】" + "；".join(
            f"{k}:{v}" for k, v in list(state["characters"].items())[:20]))
    pending = [f["text"] for f in state.get("foreshadows", []) if not f.get("resolved")]
    if pending:
        parts.append("【未回收伏笔】" + "；".join(pending[:10]))
    outlines = list_materials(book_id, "outlines")
    if outlines:
        parts.append("【大纲节选】\n" + outlines[0]["text"][:2000])
    glossary = get_glossary(book_id)
    if glossary:
        parts.append("【专有名词】" + "、".join(glossary[:80]))
    return "\n\n".join(parts)


@router.post("")
async def brainstorm(body: dict = Body(...)):
    messages = body.get("messages") or []
    messages = [{"role": m.get("role", "user"), "content": str(m.get("content", ""))}
                for m in messages if m.get("content")][-20:]
    book_id = body.get("book_id")
    system = BRAINSTORM_SYSTEM
    if body.get("with_context") and book_id:
        system += "\n\n以下是这本书的现有资料，讨论时以此为准：\n" + _book_context(book_id)

    async def event_stream():
        try:
            async for evt in chat_stream("outline", system, messages, book_id=book_id):
                yield f"data: {json.dumps(evt, ensure_ascii=False)}\n\n"
        except AIError as e:
            yield f"data: {json.dumps({'type': 'error', 'message': str(e)}, ensure_ascii=False)}\n\n"
        except Exception as e:
            yield f"data: {json.dumps({'type': 'error', 'message': f'内部错误: {e}'}, ensure_ascii=False)}\n\n"

    return StreamingResponse(event_stream(), media_type="text/event-stream",
                             headers={"Cache-Control": "no-cache"})

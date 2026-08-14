"""防崩文校验：调用「校验审读」模型检查 OOC / 剧情矛盾 / 设定冲突 / 重复桥段。"""
from ..ai_client import chat
from . import prompts
from .book_data import get_glossary, get_state, list_materials
from .summarizer import extract_json


def _build_constraints(book_id: str) -> str:
    parts = []
    cards = list_materials(book_id, "characters")
    if cards:
        parts.append("【人物设定】\n" + "\n".join(
            f"◆{c['title']}：{c['text'][:400]}" for c in cards[:15]))
    state = get_state(book_id)
    if state.get("characters"):
        parts.append("【人物当前状态】\n" + "\n".join(
            f"- {k}：{v}" for k, v in list(state["characters"].items())[:30]))
    glossary = get_glossary(book_id)
    if glossary:
        parts.append("【专有名词表】" + "、".join(glossary[:150]))
    return "\n\n".join(parts)


async def validate_text(book_id: str, text: str) -> dict:
    constraints = _build_constraints(book_id)
    raw, _usage = await chat(
        "validate", prompts.VALIDATE_SYSTEM,
        [{"role": "user", "content": prompts.validate_prompt(text[:18000], constraints)}],
        book_id=book_id, temperature=0.2, max_tokens=2000)
    data = extract_json(raw)
    if not isinstance(data, dict) or "issues" not in data:
        return {"pass": True, "issues": [],
                "note": "校验结果解析失败，原始输出：" + (raw or "")[:300]}
    return {"pass": bool(data.get("pass", not data["issues"])),
            "issues": data.get("issues", [])}

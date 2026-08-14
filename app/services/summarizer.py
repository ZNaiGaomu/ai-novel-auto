"""章节摘要 + 剧情状态机：每章写完自动归档，维护人物状态/伏笔/时间线/名词表。"""
import json
import re

from ..ai_client import chat
from . import prompts
from .book_data import (get_chapter, get_glossary, get_state, save_glossary,
                        save_state, save_summary)


def extract_json(text: str):
    """从模型输出中尽力提取 JSON 对象。"""
    text = (text or "").strip()
    text = re.sub(r"^```(?:json)?\s*|\s*```$", "", text, flags=re.MULTILINE).strip()
    try:
        return json.loads(text)
    except json.JSONDecodeError:
        pass
    start, end = text.find("{"), text.rfind("}")
    if 0 <= start < end:
        try:
            return json.loads(text[start:end + 1])
        except json.JSONDecodeError:
            pass
    return None


async def summarize_chapter(book_id: str, num: int) -> dict:
    """生成第 num 章结构化摘要并更新剧情状态。"""
    chapter = get_chapter(book_id, num)
    if not chapter or not chapter.get("text"):
        raise ValueError(f"第 {num} 章不存在或为空")

    raw, _usage = await chat(
        "summary", prompts.SUMMARY_SYSTEM,
        [{"role": "user", "content": prompts.summary_prompt(num, chapter["text"][:20000])}],
        book_id=book_id, temperature=0.3, max_tokens=2000)

    data = extract_json(raw)
    if not isinstance(data, dict):
        data = {"summary": raw[:200], "events": [], "character_states": {},
                "new_foreshadows": [], "resolved_foreshadows": [],
                "time_place": "", "new_terms": []}

    save_summary(book_id, num, data)

    # 更新剧情状态机
    state = get_state(book_id)
    for name, st in (data.get("character_states") or {}).items():
        if isinstance(name, str) and name.strip():
            state.setdefault("characters", {})[name.strip()] = str(st)
    for f in (data.get("new_foreshadows") or []):
        if f and not any(x.get("text") == f for x in state.get("foreshadows", [])):
            state.setdefault("foreshadows", []).append(
                {"text": str(f), "chapter": num, "resolved": False})
    for f in (data.get("resolved_foreshadows") or []):
        for x in state.get("foreshadows", []):
            if not x.get("resolved") and (str(f) in x.get("text", "")
                                          or x.get("text", "") in str(f)):
                x["resolved"] = True
                x["resolved_chapter"] = num
    if data.get("time_place"):
        # 二批R1修复：同一章重复归档时先移除旧条目，时间线不再越积越多重复项
        timeline = [t for t in state.get("timeline", []) if t.get("chapter") != num]
        timeline.append({"chapter": num, "time_place": str(data["time_place"])})
        state["timeline"] = sorted(timeline, key=lambda t: t.get("chapter", 0))[-200:]
    state["last_chapter"] = max(int(state.get("last_chapter") or 0), num)
    save_state(book_id, state)

    # 合并名词表
    terms = get_glossary(book_id)
    for t in (data.get("new_terms") or []):
        if isinstance(t, str) and t.strip():
            terms.append(t.strip())
    save_glossary(book_id, terms)

    return data

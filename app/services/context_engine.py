"""上下文组装引擎：写每一章前，按优先级预算把资料压进模型上下文。

优先级：写作圣经 > 出场人物人设 > 大纲/细纲 > 前情摘要链 > 上一章全文 > RAG 检索 > 参考范文
"""
from ..config_store import load_config
from ..storage import read_json, book_dir
from . import prompts, rag_engine
from .book_data import (chapter_index, get_bible, get_chapter, get_glossary,
                        get_state, get_summaries, list_materials)


def _clip(text: str, budget_tokens: int, keep: str = "head") -> str:
    """按 token 预算裁剪（1 token ≈ 1.5 字）。keep=tail 保留结尾（用于上一章）。
    迭代一修复：预算 ≤0 时直接返回空串（此前会残留"已省略"占位垃圾注入上下文）。"""
    if budget_tokens <= 0:
        return ""
    limit = max(1, int(budget_tokens * 1.5))
    text = (text or "").strip()
    if len(text) <= limit:
        return text
    if keep == "tail":
        return "……（前文已省略）\n" + text[-limit:]
    return text[:limit] + "\n……（后文已省略）"


def _compact(text: str) -> str:
    """压缩注入文本：去行尾空白、3+ 连续空行合并（迭代二：减少无效 token）。"""
    import re as _re
    text = _re.sub(r"[ \t]+\n", "\n", text or "")
    return _re.sub(r"\n{3,}", "\n\n", text).strip()


def _find_chapter_outline(book_id: str, num: int) -> str:
    """优先取剧情规划板的结构化细纲卡；否则在大纲库里找"第N章"段落。"""
    plans = read_json(book_dir(book_id) / "outlines" / "plans.json", {})
    plan = plans.get(str(num))
    if plan and any(plan.get(k) for k in ("goal", "beats", "hook")):
        parts = [f"第{num}章" + (f"《{plan['title']}》" if plan.get("title") else "")]
        if plan.get("goal"):
            parts.append("本章目标：" + plan["goal"])
        if plan.get("beats"):
            parts.append("剧情节拍：" + plan["beats"])
        if plan.get("hook"):
            parts.append("章末钩子：" + plan["hook"])
        return "\n".join(parts)
    markers = [f"第{num}章", f"第 {num} 章", f"第{num:03d}章"]
    for m in list_materials(book_id, "outlines"):
        for marker in markers:
            pos = m["text"].find(marker)
            if pos >= 0:
                return m["text"][pos:pos + 500]
    return ""


def _main_outline(book_id: str) -> str:
    items = list_materials(book_id, "outlines")
    for m in items:
        if "总纲" in m["title"]:
            return m["text"]
    return items[0]["text"] if items else ""


def _char_locks(book_id: str, cap_chars: int = 1600) -> str:
    """人设锁：每人一行核心概括 + 卡中的红线句（含 禁忌/红线/绝不/OOC 的行）。"""
    lines = []
    for c in list_materials(book_id, "characters"):
        core = (c["text"].strip().splitlines() or [""])[0][:60]
        reds = [ln.strip() for ln in c["text"].splitlines()
                if any(k in ln for k in ("禁忌", "红线", "绝不", "OOC", "不会做"))][:2]
        entry = f"◆{c['title']}：{core}"
        if reds:
            entry += "｜红线：" + "；".join(r[:50] for r in reds)
        lines.append(entry)
    return "\n".join(lines)[:cap_chars]


def _pick_characters(book_id: str, hint: str, budget: int) -> str:
    """优先注入 hint（细纲+走向+上一章结尾）中出现的人物，预算内再补其余。"""
    cards = list_materials(book_id, "characters")
    if not cards:
        return ""
    mentioned = [c for c in cards if c["title"] and c["title"] in hint]
    others = [c for c in cards if c not in mentioned]
    parts, used = [], 0
    limit = int(budget * 1.5)
    for c in mentioned + others:
        block = f"◆{c['title']}\n{c['text']}"
        if used + len(block) > limit and parts:
            if c in mentioned:  # 出场人物至少给压缩版
                block = f"◆{c['title']}\n{c['text'][:300]}"
                if used + len(block) > limit:
                    break
            else:
                break
        parts.append(block)
        used += len(block)
    return "\n\n".join(parts)


def _summary_chain(book_id: str, upto: int, budget: int) -> str:
    """最近 5 章完整摘要 + 更早章节一句话事件链。"""
    summaries = get_summaries(book_id)
    # 二批R1修复：脏数据键（非数字）此前会让整个上下文组装崩掉
    nums = sorted(int(k) for k in summaries if str(k).isdigit() and int(k) < upto)
    if not nums:
        return ""
    recent = nums[-5:]
    older = nums[:-5]
    parts = []
    if older:
        line = "；".join(
            f"第{n}章:{(summaries[str(n)].get('summary') or '')[:40]}" for n in older)
        parts.append("【早期剧情速览】" + line)
    for n in recent:
        s = summaries[str(n)]
        seg = f"【第{n}章摘要】{s.get('summary', '')}"
        if s.get("events"):
            seg += "\n关键事件：" + "；".join(s["events"][:5])
        parts.append(seg)
    return _clip("\n".join(parts), budget, keep="tail")


def _state_block(book_id: str) -> str:
    state = get_state(book_id)
    parts = []
    if state.get("characters"):
        parts.append("【人物当前状态】\n" + "\n".join(
            f"- {name}：{st}" for name, st in list(state["characters"].items())[:30]))
    pending = [f for f in state.get("foreshadows", []) if not f.get("resolved")]
    if pending:
        parts.append("【未回收伏笔】\n" + "\n".join(
            f"- {f.get('text', '')}（第{f.get('chapter', '?')}章埋设）" for f in pending[:15]))
    return "\n".join(parts)


async def build_chapter_context(book_id: str, num: int, title: str,
                                direction: str, target_words: int,
                                template_system: str | None = None) -> dict:
    """组装写第 num 章的 system + user 消息。返回 {system, user, debug}。"""
    cfg = load_config()
    budget = dict(cfg.get("generation", {}).get("context_budget", {}))
    # 迭代二：token 智能分配 —— 按写作链首个档案的上下文窗口自动压缩预算，
    # 小窗口模型不超限、不浪费；大窗口模型不受影响
    from ..config_store import get_profile, normalize_role
    _wconf = normalize_role(cfg.get("roles", {}).get("writing"))
    _first = get_profile(cfg, _wconf["chain"][0]) if _wconf["chain"] else None
    window = int((_first or {}).get("context_window") or 0) or 128000
    max_out = int(cfg.get("generation", {}).get("max_output_tokens", 8000))
    available = max(4000, int(window * 0.85) - max_out - 3000)  # 预留系统提示与开销
    total = sum(int(v) for v in budget.values() if int(v) > 0) or 1
    if total > available:
        scale = available / total
        budget = {k: int(int(v) * scale) for k, v in budget.items()}
    meta = read_json(book_dir(book_id) / "meta.json", {})

    system_parts = [template_system or prompts.WRITER_SYSTEM]
    # 迭代三：人设锁死 —— 每位人物的核心性格与行为红线固定在 system 头部，
    # 不参与 user 区预算裁剪，长连载中永不被挤出上下文，从根上防 OOC
    locks = _char_locks(book_id)
    if locks:
        system_parts.append("【人设锁（最高优先级，任何情节都不得违背）】\n" + locks)
    bible = get_bible(book_id)
    if bible:
        system_parts.append("【写作圣经（NotebookLM 深度理解，必须严格遵守）】\n"
                            + _clip(bible, int(budget.get("bible", 3000))))
    glossary = get_glossary(book_id)
    if glossary:
        system_parts.append("【专有名词表（写法必须完全一致）】\n" + "、".join(glossary[:200]))

    chapter_outline = _find_chapter_outline(book_id, num)
    prev = get_chapter(book_id, num - 1) if num > 1 else None
    prev_tail = (prev["text"][-800:] if prev else "")
    hint = f"{chapter_outline}\n{direction}\n{prev_tail}"

    sections: list[tuple[str, str]] = []
    sections.append(("书籍信息",
                     f"书名：{meta.get('name', book_id)}\n"
                     f"题材标签：{'、'.join(meta.get('tags', []))}\n"
                     f"简介：{meta.get('intro', '')}"))

    chars = _pick_characters(book_id, hint, int(budget.get("characters", 4000)))
    if chars:
        sections.append(("人物设定（出场人物优先）", chars))

    worldview = "\n\n".join(
        f"◆{m['title']}\n{m['text']}" for m in list_materials(book_id, "worldview"))
    if worldview:
        sections.append(("世界观设定", _clip(worldview, int(budget.get("worldview", 4000)))))

    outline = _main_outline(book_id)
    if outline:
        sections.append(("全书大纲（节选）", _clip(outline, int(budget.get("outline", 3000)))))
    if chapter_outline:
        sections.append((f"第{num}章细纲", chapter_outline))

    state_block = _state_block(book_id)
    if state_block:
        sections.append(("剧情状态追踪", state_block))

    chain = _summary_chain(book_id, num, int(budget.get("summaries", 4000)))
    if chain:
        sections.append(("前情摘要链", chain))

    if prev:
        sections.append((f"上一章（第{num - 1}章《{prev.get('title', '')}》）全文",
                         _clip(prev["text"], int(budget.get("prev_chapter", 12000)), keep="tail")))

    rag_hits = []
    try:
        query = f"{title} {direction} {chapter_outline}".strip() or prev_tail[-300:]
        rag_hits = await rag_engine.search(book_id, query)
    except Exception as e:
        from ..applog import log_warn
        log_warn(f"RAG 检索失败（已跳过注入）{book_id}: {e}")
        rag_hits = []
    if rag_hits:
        rag_text = "\n\n".join(f"◆[{h['cat']}·{h['src']}] {h['text']}" for h in rag_hits)
        sections.append(("资料库相关摘录（RAG 检索）",
                         _clip(rag_text, int(budget.get("rag", 5000)))))

    refs = list_materials(book_id, "references")
    if refs:
        ref_text = "\n\n".join(f"◆{m['title']}\n{m['text']}" for m in refs[:2])
        sections.append(("参考范文（只模仿文风，禁止照搬情节）",
                         _clip(ref_text, int(budget.get("references", 3000)))))

    # 迭代一修复：预算为 0 或裁剪后为空的板块直接丢弃，不再注入空壳标题
    sections = [(n, _compact(c)) for n, c in sections if (c or "").strip()]
    user_parts = [f"====== {name} ======\n{content}" for name, content in sections]
    user_parts.append("====== 写作任务 ======\n"
                      + prompts.chapter_task_prompt(num, title, direction, target_words))

    system = "\n\n".join(system_parts)
    user = "\n\n".join(user_parts)
    debug = {
        "sections": [{"name": n, "chars": len(c)} for n, c in sections],
        "system_chars": len(system),
        "user_chars": len(user),
        "rag_hits": len(rag_hits),
    }
    return {"system": system, "user": user, "debug": debug}

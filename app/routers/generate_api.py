"""生成 API：六大写作模式，SSE 流式输出 + 上下文预览。"""
import json

from fastapi import APIRouter, Body, HTTPException
from fastapi.responses import StreamingResponse

from ..ai_client import AIError, chat_stream
from ..storage import book_dir, read_json
from ..services import prompts
from ..services.book_data import materials_brief
from ..services.context_engine import _main_outline, build_chapter_context

router = APIRouter(prefix="/api/generate", tags=["generate"])

MODES = ["chapter", "full_outline", "volume_outline", "polish", "expand", "shrink", "rewrite"]


def _template_system(template: dict | None) -> str | None:
    if template and template.get("system"):
        return template["system"]
    return None


async def _build_request(body: dict) -> tuple[str, str, str, str | None]:
    """返回 (role, system, user_prompt, book_id)。"""
    mode = body.get("mode")
    book_id = body.get("book_id")
    p = body.get("params") or {}
    template_system = _template_system(body.get("template"))

    if mode == "chapter":
        if not book_id:
            raise AIError("请先选择书籍")
        ctx = await build_chapter_context(
            book_id, int(p.get("num") or 1), p.get("title") or "",
            p.get("direction") or "", int(p.get("target_words") or 3000),
            template_system)
        return "writing", ctx["system"], ctx["user"], book_id

    if mode == "full_outline":
        if not book_id:
            raise AIError("请先选择书籍")
        meta = read_json(book_dir(book_id) / "meta.json", {})
        brief = materials_brief(book_id)
        return ("outline", prompts.OUTLINE_SYSTEM,
                prompts.full_outline_prompt(meta, brief, p.get("req") or ""), book_id)

    if mode == "volume_outline":
        if not book_id:
            raise AIError("请先选择书籍")
        meta = read_json(book_dir(book_id) / "meta.json", {})
        main = _main_outline(book_id)
        return ("outline", prompts.OUTLINE_SYSTEM,
                prompts.volume_outline_prompt(meta, main[:8000], p.get("req") or ""),
                book_id)

    if mode == "polish":
        text = p.get("text") or ""
        if not text.strip():
            raise AIError("请提供待润色文本")
        return ("polish", prompts.POLISH_SYSTEM,
                prompts.polish_prompt(text, p.get("req") or ""), book_id)

    if mode == "continue_snippet":
        # 在编辑器光标处续写一小段（带全书上下文约束）
        if not book_id:
            raise AIError("请先选择书籍")
        before = (p.get("before") or "")[-3000:]
        length = int(p.get("length") or 500)
        ctx = await build_chapter_context(
            book_id, int(p.get("num") or 1), "", "", length, template_system)
        user = (ctx["user"].split("====== 写作任务 ======")[0]
                + "====== 写作任务 ======\n"
                + f"以下是本章已写到的位置，请紧接着最后一个字自然续写约 {length} 字"
                  "（保持同一场景节奏，不要另起章节、不要重复已写内容、不要任何解释）：\n\n"
                + before)
        return "writing", ctx["system"], user, book_id

    if mode == "snippet_tool":
        # 选中片段快捷加工：desc/dialog/emotion/tighten
        text = p.get("text") or ""
        if not text.strip():
            raise AIError("请先在编辑器中选中一段文字")
        tool = p.get("tool") or "desc"
        req_map = {
            "desc": "增强画面感与细节描写（视觉/听觉/动作），保持原有情节与人物不变",
            "dialog": "优化对话：更符合人物性格、更有张力与潜台词，保持对话内容主旨不变",
            "emotion": "加强情绪渲染：放大人物内心感受与氛围铺垫，不改变情节走向",
            "tighten": "收紧节奏：删掉冗余与废话，保留信息量，让文字更干脆有力",
        }
        return ("polish", prompts.POLISH_SYSTEM,
                f"请对以下小说片段做处理：{req_map.get(tool, tool)}。只输出处理后的正文。\n\n【原文】\n{text}",
                book_id)

    if mode == "imitate":
        # 仿写实验室：按语料文风卡写迁移样章（v24）
        cid = p.get("cid") or ""
        plot = (p.get("plot") or "").strip()
        if not plot:
            raise AIError("请填写要仿写的情节梗概")
        from .corpus_api import _get_entry
        entry = _get_entry(cid)
        card = entry.get("style_card") or ""
        if not card:
            raise AIError("该语料还没有文风卡，请先在学习中心提炼")
        system = (prompts.WRITER_SYSTEM
                  + "\n\n【文风卡（必须严格模仿以下风格，但严禁抄袭原作情节与语句）】\n"
                  + card[:6000])
        user = (f"请用上述文风写一段约 {int(p.get('target_words') or 1000)} 字的小说片段。\n"
                f"【情节梗概】{plot}\n"
                "只输出正文，不要标题与解释。")
        return "writing", system, user, book_id

    if mode == "naming":
        ntype = p.get("ntype") or "人名"
        req = p.get("req") or ""
        meta = read_json(book_dir(book_id) / "meta.json", {}) if book_id else {}
        tags = "、".join(meta.get("tags", []) or [])
        return ("outline",
                "你是精通中文小说命名艺术的策划，起的名字既贴合题材气质又朗朗上口、不落俗套。",
                f"请为一部题材为「{tags or '未指定'}」的小说起 10 个{ntype}。\n"
                f"{('具体要求：' + req) if req else ''}\n"
                "一行一个，名字后用一句话（≤15字）说明气质/寓意，格式：名字——说明。不要编号。",
                book_id)

    if mode == "title":
        text = p.get("text") or ""
        if not text.strip():
            raise AIError("章节内容为空，无法起标题")
        return ("polish", "你是资深小说编辑，擅长起精炼有吸引力的章节标题。",
                "请为以下章节起 5 个候选标题（4-10 字，有悬念感或画面感），"
                "一行一个，不要编号、不要解释：\n\n" + text[:4000], book_id)

    if mode in ("expand", "shrink", "rewrite"):
        text = p.get("text") or ""
        if not text.strip():
            raise AIError("请提供待处理文本")
        return ("polish", prompts.POLISH_SYSTEM,
                prompts.rewrite_prompt(text, mode, p.get("req") or ""), book_id)

    raise AIError(f"未知模式：{mode}，可选：{MODES}")


@router.post("")
async def generate(body: dict = Body(...)):
    """SSE 流式生成。事件：start / delta / done / error。
    迭代二：body.profile_id 可热切换 —— 本次生成临时指定某个档案，绕过角色链。"""
    try:
        role, system, user, book_id = await _build_request(body)
    except AIError as e:
        raise HTTPException(400, str(e))

    p = body.get("params") or {}
    profile_override = None
    if body.get("profile_id"):
        from ..config_store import get_profile, load_config as _lc
        profile_override = get_profile(_lc(), body["profile_id"])
        if not profile_override:
            raise HTTPException(400, "指定的模型档案不存在")

    async def event_stream():
        import time as _t
        from ..services import genlog
        started = _t.monotonic()
        mode = body.get("mode", "")
        try:
            async for evt in chat_stream(
                    role, system, [{"role": "user", "content": user}],
                    book_id=book_id,
                    temperature=p.get("temperature"),
                    max_tokens=p.get("max_tokens"),
                    profile_override=profile_override):
                if evt.get("type") == "done":
                    genlog.record(mode, book_id, len(evt.get("text") or ""),
                                  profile=(evt.get("usage") or {}).get("profile", ""),
                                  seconds=_t.monotonic() - started, ok=True)
                yield f"data: {json.dumps(evt, ensure_ascii=False)}\n\n"
        except AIError as e:
            genlog.record(mode, book_id, 0, seconds=_t.monotonic() - started,
                          ok=False, note=str(e))
            yield f"data: {json.dumps({'type': 'error', 'message': str(e)}, ensure_ascii=False)}\n\n"
        except Exception as e:  # 兜底：任何异常都以事件形式告知前端
            yield f"data: {json.dumps({'type': 'error', 'message': f'内部错误: {e}'}, ensure_ascii=False)}\n\n"

    return StreamingResponse(event_stream(), media_type="text/event-stream",
                             headers={"Cache-Control": "no-cache",
                                      "X-Accel-Buffering": "no"})


@router.post("/preview")
async def preview_context(body: dict = Body(...)):
    """预览写章节时实际组装的上下文（调试/透明化）。"""
    book_id = body.get("book_id")
    if not book_id:
        raise HTTPException(400, "请先选择书籍")
    p = body.get("params") or {}
    try:
        ctx = await build_chapter_context(
            book_id, int(p.get("num") or 1), p.get("title") or "",
            p.get("direction") or "", int(p.get("target_words") or 3000),
            _template_system(body.get("template")))
    except Exception as e:
        raise HTTPException(400, f"上下文组装失败：{e}")
    return {"debug": ctx["debug"], "system": ctx["system"], "user": ctx["user"]}

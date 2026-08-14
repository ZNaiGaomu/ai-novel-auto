"""统一 AI 调用中心。

- 自动适配 OpenAI 通用格式 与 Anthropic 原生格式（可手动指定）
- 支持流式 / 非流式
- 自动重试、失败自动切换备用档案
- 每次调用记录 token 用量，并受成本护栏约束
"""
import asyncio
import json
from typing import AsyncGenerator

import httpx

from .config_store import load_config, resolve_role_chain
from .usage import check_budget, est_tokens, record_usage


class AIError(Exception):
    pass


class _SkipProfile(Exception):
    """R3 内部信号：当前档案不可用（认证/权限类失败），直接切换下一个。"""


def detect_format(profile: dict) -> str:
    fmt = (profile.get("api_format") or "auto").lower()
    if fmt in ("openai", "anthropic"):
        return fmt
    url = (profile.get("base_url") or "").lower()
    model = (profile.get("model") or "").lower()
    if "anthropic" in url or model.startswith("claude"):
        return "anthropic"
    return "openai"


def build_url(profile: dict, fmt: str) -> str:
    base = (profile.get("base_url") or "").strip().rstrip("/")
    if not base:
        raise AIError("API 地址为空，请在配置中心填写")
    if fmt == "anthropic":
        if base.endswith("/messages"):
            return base
        if base.endswith("/v1"):
            return base + "/messages"
        return base + "/v1/messages"
    if base.endswith("/chat/completions"):
        return base
    if base.endswith("/v1"):
        return base + "/chat/completions"
    return base + "/v1/chat/completions"


def build_headers(profile: dict, fmt: str) -> dict:
    key = (profile.get("api_key") or "").strip()
    if fmt == "anthropic":
        return {
            "x-api-key": key,
            "anthropic-version": "2023-06-01",
            "content-type": "application/json",
        }
    return {"Authorization": f"Bearer {key}", "Content-Type": "application/json"}


def build_payload(profile: dict, fmt: str, system: str, messages: list[dict],
                  temperature: float, max_tokens: int, stream: bool) -> dict:
    if fmt == "anthropic":
        payload = {
            "model": profile.get("model"),
            "max_tokens": max_tokens,
            "temperature": temperature,
            "messages": messages,
            "stream": stream,
        }
        if system:
            payload["system"] = system
        return payload
    full = ([{"role": "system", "content": system}] if system else []) + messages
    return {
        "model": profile.get("model"),
        "messages": full,
        "temperature": temperature,
        "max_tokens": max_tokens,
        "stream": stream,
    }


def _extract_text_nonstream(fmt: str, data: dict) -> tuple[str, int, int]:
    """返回 (文本, 输入token, 输出token)；token 拿不到时为 0。"""
    if fmt == "anthropic":
        parts = data.get("content") or []
        text = "".join(p.get("text", "") for p in parts if p.get("type") == "text")
        usage = data.get("usage") or {}
        return text, int(usage.get("input_tokens") or 0), int(usage.get("output_tokens") or 0)
    choices = data.get("choices") or []
    text = ""
    if choices:
        text = (choices[0].get("message") or {}).get("content") or ""
    usage = data.get("usage") or {}
    return text, int(usage.get("prompt_tokens") or 0), int(usage.get("completion_tokens") or 0)


def _parse_stream_line(fmt: str, line: str) -> dict | None:
    """把一行 SSE 解析为 {'text':...} / {'in':n} / {'out':n}，无关行返回 None。"""
    line = line.strip()
    if not line.startswith("data:"):
        return None
    body = line[5:].strip()
    if not body or body == "[DONE]":
        return None
    try:
        data = json.loads(body)
    except json.JSONDecodeError:
        return None
    if fmt == "anthropic":
        etype = data.get("type")
        if etype == "content_block_delta":
            delta = data.get("delta") or {}
            if delta.get("type") == "text_delta":
                return {"text": delta.get("text", "")}
        elif etype == "message_start":
            usage = ((data.get("message") or {}).get("usage")) or {}
            return {"in": int(usage.get("input_tokens") or 0)}
        elif etype == "message_delta":
            usage = data.get("usage") or {}
            return {"out": int(usage.get("output_tokens") or 0)}
        elif etype == "error":
            err = (data.get("error") or {}).get("message", "未知错误")
            raise AIError(f"上游返回错误: {err}")
        return None
    # 迭代一修复：OpenAI 格式流中的 error 事件此前被静默忽略，可能表现为"生成无响应"
    if isinstance(data.get("error"), dict):
        raise AIError(f"上游返回错误: {data['error'].get('message', '未知错误')}")
    choices = data.get("choices") or []
    if choices:
        delta = choices[0].get("delta") or {}
        content = delta.get("content")
        if content:
            return {"text": content}
    usage = data.get("usage")
    if usage:
        return {"in": int(usage.get("prompt_tokens") or 0),
                "out": int(usage.get("completion_tokens") or 0)}
    return None


def _est_prompt_tokens(system: str, messages: list[dict]) -> int:
    """二批R1修复：此前用 "x"*N 占位串喂给按 CJK 计数的 est_tokens，
    中文提示词 token 被低估约 4 倍，成本护栏与统计双双失真。改为按真实内容估算。"""
    total = est_tokens(system or "")
    for m in messages:
        c = m.get("content")
        total += est_tokens(c if isinstance(c, str) else str(c))
    return total


async def chat_stream(role: str, system: str, messages: list[dict],
                      book_id: str | None = None,
                      temperature: float | None = None,
                      max_tokens: int | None = None,
                      profile_override: dict | None = None,
                      ) -> AsyncGenerator[dict, None]:
    """流式调用。产出事件：
    {"type":"start","profile":名称}
    {"type":"delta","text":片段}
    {"type":"done","text":全文,"usage":{...}}
    失败自动重试/切换备用；若已输出过内容则不再切换（避免文本重复）。
    """
    cfg = load_config()
    budget_msg = check_budget(cfg, book_id)
    if budget_msg:
        raise AIError(budget_msg)

    chain = [profile_override] if profile_override else resolve_role_chain(cfg, role)
    if not chain:
        raise AIError("尚未配置任何可用模型，请到「配置中心」添加 API 档案并设置角色分工")

    gen_cfg = cfg.get("generation", {})
    temp = temperature if temperature is not None else float(gen_cfg.get("temperature", 0.8))
    max_out = max_tokens or int(gen_cfg.get("max_output_tokens", 8000))
    timeout = float(gen_cfg.get("timeout_sec", 300))
    retries = int(gen_cfg.get("retries", 2))

    errors: list[str] = []
    for profile in chain:
        fmt = detect_format(profile)
        url = build_url(profile, fmt)
        headers = build_headers(profile, fmt)
        payload = build_payload(profile, fmt, system, messages, temp, max_out, stream=True)
        # R3：档案级超时覆盖（在档案上配 timeout_sec 字段即可单独控制）
        p_timeout = float(profile.get("timeout_sec") or timeout)

        for attempt in range(retries + 1):
            emitted = False
            full_parts: list[str] = []
            in_tok = out_tok = 0
            try:
                async with httpx.AsyncClient(timeout=httpx.Timeout(p_timeout, connect=30)) as client:
                    async with client.stream("POST", url, headers=headers, json=payload) as resp:
                        if resp.status_code >= 400:
                            body = (await resp.aread()).decode("utf-8", "replace")[:500]
                            # R3：认证/权限/路径类错误重试无意义，立刻切下一档案
                            if resp.status_code in (401, 403, 404):
                                errors.append(f"[{profile.get('name')}] HTTP {resp.status_code}(不可重试): {body[:200]}")
                                raise _SkipProfile()
                            raise AIError(f"HTTP {resp.status_code}: {body}")
                        yield {"type": "start", "profile": profile.get("name") or profile.get("model")}
                        async for line in resp.aiter_lines():
                            evt = _parse_stream_line(fmt, line)
                            if not evt:
                                continue
                            if "text" in evt:
                                emitted = True
                                full_parts.append(evt["text"])
                                yield {"type": "delta", "text": evt["text"]}
                            if "in" in evt:
                                in_tok = evt["in"] or in_tok
                            if "out" in evt:
                                out_tok = evt["out"] or out_tok
                full_text = "".join(full_parts)
                if not in_tok:
                    in_tok = _est_prompt_tokens(system, messages)
                if not out_tok:
                    out_tok = est_tokens(full_text)
                record_usage(profile.get("id", ""), book_id, in_tok, out_tok)
                yield {"type": "done", "text": full_text,
                       "usage": {"input_tokens": in_tok, "output_tokens": out_tok,
                                 "profile": profile.get("name") or profile.get("model")}}
                return
            except _SkipProfile:
                break  # 换下一个档案
            except AIError as e:
                errors.append(f"[{profile.get('name')}] {e}")
                if emitted:
                    raise AIError("生成中断：" + str(e))
            except (httpx.HTTPError, asyncio.TimeoutError, OSError) as e:
                errors.append(f"[{profile.get('name')}] {type(e).__name__}: {e}")
                if emitted:
                    raise AIError(f"生成中断（网络异常）: {e}")
            # R3：退避加随机抖动，避免多任务同时失败后齐步重试再次压垮上游
            import random as _random
            await asyncio.sleep(min(2 * (attempt + 1), 6) * (0.7 + _random.random() * 0.6))
    raise AIError("所有模型档案均调用失败：\n" + "\n".join(errors[-6:]))


async def chat(role: str, system: str, messages: list[dict],
               book_id: str | None = None,
               temperature: float | None = None,
               max_tokens: int | None = None,
               profile_override: dict | None = None) -> tuple[str, dict]:
    """非流式：直接返回 (全文, usage)。内部复用流式通道。"""
    text, usage = "", {}
    async for evt in chat_stream(role, system, messages, book_id=book_id,
                                 temperature=temperature, max_tokens=max_tokens,
                                 profile_override=profile_override):
        if evt["type"] == "done":
            text, usage = evt["text"], evt["usage"]
    return text, usage


async def embed_texts(texts: list[str], book_id: str | None = None) -> list[list[float]]:
    """向量化（OpenAI /embeddings 格式）。未配置 embedding 角色时抛出 AIError。"""
    cfg = load_config()
    from .config_store import get_profile, normalize_role
    emb_conf = normalize_role(cfg.get("roles", {}).get("embedding"))
    profile = None
    for pid in emb_conf["chain"]:
        profile = get_profile(cfg, pid)
        if profile:
            break
    if not profile:
        raise AIError("未配置「向量检索」模型档案（需支持 /embeddings 接口），"
                      "可改用关键词检索模式或在配置中心添加")
    base = (profile.get("base_url") or "").strip().rstrip("/")
    if base.endswith("/embeddings"):
        url = base
    elif base.endswith("/v1"):
        url = base + "/embeddings"
    else:
        url = base + "/v1/embeddings"
    headers = {"Authorization": f"Bearer {profile.get('api_key', '')}",
               "Content-Type": "application/json"}
    timeout = float(cfg.get("generation", {}).get("timeout_sec", 300))
    try:
        async with httpx.AsyncClient(timeout=timeout) as client:
            resp = await client.post(url, headers=headers,
                                     json={"model": profile.get("model"), "input": texts})
            if resp.status_code >= 400:
                raise AIError(f"embedding 调用失败 HTTP {resp.status_code}: {resp.text[:300]}")
            data = resp.json()
    except httpx.HTTPError as e:
        raise AIError(f"embedding 网络异常: {e}") from e
    items = sorted(data.get("data", []), key=lambda x: x.get("index", 0))
    vectors = [item.get("embedding") or [] for item in items]
    if len(vectors) != len(texts):
        raise AIError("embedding 返回数量与输入不一致")
    total_chars = sum(len(t) for t in texts)
    record_usage(profile.get("id", ""), book_id, est_tokens("x" * total_chars), 0)
    return vectors

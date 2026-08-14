"""配置中心 API：API 档案、角色分工、生成参数、护栏、敏感词、连接测试。"""
from fastapi import APIRouter, Body, HTTPException

from ..ai_client import AIError, chat
from ..config_store import (ROLE_NAMES, load_config, new_profile_id,
                            save_config)

router = APIRouter(prefix="/api/config", tags=["config"])


@router.get("")
def get_config():
    cfg = load_config()
    return {"config": cfg, "role_names": ROLE_NAMES}


@router.put("")
def put_config(body: dict = Body(...)):
    cfg = body.get("config")
    if not isinstance(cfg, dict):
        raise HTTPException(400, "缺少 config 字段")
    # 为新档案补 id
    for p in cfg.get("api_profiles", []):
        if not p.get("id"):
            p["id"] = new_profile_id()
    saved = save_config(cfg)
    return {"ok": True, "config": saved}


@router.get("/export")
def export_config(with_keys: bool = False):
    """备份配置为 JSON。默认脱敏（不含 Key），with_keys=true 时包含。"""
    cfg = load_config()
    if not with_keys:
        cfg = {**cfg, "api_profiles": [
            {**p, "api_key": ""} for p in cfg.get("api_profiles", [])]}
    return {"config": cfg}


@router.post("/import")
def import_config(body: dict = Body(...)):
    """从备份恢复配置。空 Key 的档案保留本机已有 Key。"""
    incoming = body.get("config")
    if not isinstance(incoming, dict):
        raise HTTPException(400, "备份文件格式不正确：缺少 config 字段")
    current = load_config()
    existing_keys = {p.get("id"): p.get("api_key", "")
                     for p in current.get("api_profiles", [])}
    for p in incoming.get("api_profiles", []):
        if not p.get("api_key") and p.get("id") in existing_keys:
            p["api_key"] = existing_keys[p["id"]]
        if not p.get("id"):
            p["id"] = new_profile_id()
    saved = save_config(incoming)
    return {"ok": True, "config": saved}


@router.post("/test")
async def test_profile(body: dict = Body(...)):
    """用一条最小消息测试某个档案的连通性。"""
    profile = body.get("profile")
    if not isinstance(profile, dict) or not profile.get("base_url"):
        raise HTTPException(400, "请提供完整的档案信息（含 API 地址）")
    try:
        text, usage = await chat("writing", "",
                                 [{"role": "user", "content": "请只回复两个字：正常"}],
                                 max_tokens=20, temperature=0,
                                 profile_override=profile)
        return {"ok": True, "reply": text.strip()[:50], "usage": usage}
    except AIError as e:
        return {"ok": False, "error": str(e)}

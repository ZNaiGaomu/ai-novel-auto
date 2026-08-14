"""全局配置：API 档案、模型角色分工、生成参数、预算护栏、敏感词等。
全部可在界面上配置，保存于 data/config/config.json。"""
import copy
import uuid

from .storage import CONFIG_DIR, ensure_dirs, read_json, write_json

CONFIG_PATH = CONFIG_DIR / "config.json"

# 角色分工：不同环节可以用不同的模型档案
ROLE_KEYS = ["writing", "polish", "outline", "summary", "validate", "embedding"]
ROLE_NAMES = {
    "writing": "正文写作",
    "polish": "润色修改",
    "outline": "大纲细纲",
    "summary": "摘要提炼",
    "validate": "校验审读",
    "embedding": "向量检索",
}

DEFAULT_CONFIG = {
    # API 档案：URL + Key + 模型名，可保存任意多套
    "api_profiles": [],
    # 路由链（参考 Obsidian 插件的 purposeRouting 设计）：
    # 每个环节一条有序模型链 chain=[档案id,...]，槽位数量不限；
    # strategy: failover=按顺序1→N故障转移；round_robin=每次请求轮询起点，失败继续顺延
    "roles": {k: {"chain": [], "strategy": "failover"} for k in ROLE_KEYS},
    "generation": {
        "temperature": 0.8,
        "max_output_tokens": 8000,
        "timeout_sec": 300,
        "retries": 2,
        "target_words_default": 3000,
        # 上下文组装预算（单位：token 估算值），按优先级注入
        "context_budget": {
            "bible": 3000,
            "characters": 4000,
            "worldview": 4000,
            "outline": 3000,
            "summaries": 4000,
            "prev_chapter": 12000,
            "rag": 5000,
            "references": 3000,
        },
    },
    # 成本护栏：0 表示不限制
    "limits": {"daily_token_limit": 0, "per_book_token_limit": 0},
    "sensitive_words": [],
    "batch": {"pause_between_sec": 3, "auto_summary": True,
              "auto_validate": False, "auto_polish": False},
    "rag": {"chunk_size": 600, "chunk_overlap": 100, "top_k": 6},
}


def _merge_defaults(cfg: dict, default: dict) -> dict:
    """补齐缺失字段（版本升级后新配置项自动出现），不覆盖已有值。"""
    result = copy.deepcopy(default)
    for key, value in (cfg or {}).items():
        if isinstance(value, dict) and isinstance(result.get(key), dict):
            result[key] = _merge_defaults(value, result[key])
        else:
            result[key] = value
    return result


def load_config() -> dict:
    ensure_dirs()
    raw = read_json(CONFIG_PATH, {})
    cfg = _merge_defaults(raw, DEFAULT_CONFIG)
    # 旧版角色配置迁移：{primary, fallbacks} → {chain, strategy}
    for key, conf in list(cfg.get("roles", {}).items()):
        if isinstance(conf, dict) and not conf.get("chain") and (
                conf.get("primary") or conf.get("fallbacks")):
            cfg["roles"][key] = normalize_role(
                {"primary": conf.get("primary"), "fallbacks": conf.get("fallbacks")})
        else:
            cfg["roles"][key] = normalize_role(conf)
    return cfg


def save_config(cfg: dict) -> dict:
    merged = _merge_defaults(cfg, DEFAULT_CONFIG)
    write_json(CONFIG_PATH, merged)
    return merged


def get_profile(cfg: dict, profile_id: str) -> dict | None:
    for p in cfg.get("api_profiles", []):
        if p.get("id") == profile_id:
            return p
    return None


def new_profile_id() -> str:
    return uuid.uuid4().hex[:8]


def normalize_role(conf) -> dict:
    """统一角色配置为 {chain:[id...], strategy}；兼容旧版 {primary, fallbacks}。"""
    if not isinstance(conf, dict):
        return {"chain": [], "strategy": "failover"}
    if "chain" in conf:
        chain = [str(x) for x in (conf.get("chain") or []) if x]
        strategy = conf.get("strategy") if conf.get("strategy") in ("failover", "round_robin") else "failover"
        return {"chain": chain, "strategy": strategy}
    # 旧版迁移
    chain = []
    if conf.get("primary"):
        chain.append(conf["primary"])
    chain.extend(x for x in (conf.get("fallbacks") or []) if x)
    return {"chain": chain, "strategy": "failover"}


def _rotation_path():
    return CONFIG_DIR / "rotation.json"


def _next_rotation_index(role: str, length: int) -> int:
    """轮询计数器：每次调用起点顺移一位（落盘持久，重启不重置）。"""
    if length <= 1:
        return 0
    data = read_json(_rotation_path(), {})
    idx = int(data.get(role) or 0) % length
    data[role] = (idx + 1) % length
    write_json(_rotation_path(), data)
    return idx


def resolve_role_chain(cfg: dict, role: str) -> list[dict]:
    """返回该角色的有序档案链（按 id 去重）。
    - failover：按配置顺序 1→N
    - round_robin：起点每次轮转（如 [B,C,A]），失败仍可顺延到链上其它档案
    - 未配置时回退到 writing 环节的链
    """
    roles = cfg.get("roles", {})
    conf = normalize_role(roles.get(role))
    ids = conf["chain"]
    if not ids and role != "writing":
        conf = normalize_role(roles.get("writing"))
        ids = conf["chain"]
    # 去重保持顺序
    seen, ordered = set(), []
    for pid in ids:
        if pid not in seen:
            seen.add(pid)
            ordered.append(pid)
    if conf.get("strategy") == "round_robin" and len(ordered) > 1:
        start = _next_rotation_index(role, len(ordered))
        ordered = ordered[start:] + ordered[:start]
    chain = []
    for pid in ordered:
        p = get_profile(cfg, pid)
        if p:
            chain.append(p)
    return chain

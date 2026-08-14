"""token 用量统计：按日期 / 模型档案 / 书籍三个维度累计，用于统计页与成本护栏。"""
import threading
import time

from .storage import CONFIG_DIR, read_json, write_json

USAGE_PATH = CONFIG_DIR / "usage.json"
_lock = threading.Lock()


def _today() -> str:
    return time.strftime("%Y-%m-%d")


def _empty_bucket() -> dict:
    return {"in": 0, "out": 0, "calls": 0}


def load_usage() -> dict:
    return read_json(USAGE_PATH, {"days": {}, "total": _empty_bucket(),
                                  "by_profile": {}, "by_book": {}})


def record_usage(profile_id: str, book_id: str | None,
                 input_tokens: int, output_tokens: int) -> None:
    with _lock:
        data = load_usage()
        day = data["days"].setdefault(_today(), _empty_bucket())
        for bucket in (day, data["total"]):
            bucket["in"] += input_tokens
            bucket["out"] += output_tokens
            bucket["calls"] += 1
        if profile_id:
            b = data["by_profile"].setdefault(profile_id, _empty_bucket())
            b["in"] += input_tokens
            b["out"] += output_tokens
            b["calls"] += 1
        if book_id:
            b = data["by_book"].setdefault(book_id, _empty_bucket())
            b["in"] += input_tokens
            b["out"] += output_tokens
            b["calls"] += 1
        write_json(USAGE_PATH, data)


def today_tokens() -> int:
    data = load_usage()
    day = data["days"].get(_today(), _empty_bucket())
    return day["in"] + day["out"]


def book_tokens(book_id: str) -> int:
    data = load_usage()
    b = data["by_book"].get(book_id, _empty_bucket())
    return b["in"] + b["out"]


def check_budget(cfg: dict, book_id: str | None) -> str | None:
    """超出预算返回提示文本，未超返回 None。0 表示不限。"""
    limits = cfg.get("limits", {})
    daily = int(limits.get("daily_token_limit") or 0)
    per_book = int(limits.get("per_book_token_limit") or 0)
    if daily and today_tokens() >= daily:
        return f"已达到今日 token 预算上限（{daily}），可在「配置中心-成本护栏」调整"
    if per_book and book_id and book_tokens(book_id) >= per_book:
        return f"本书已达到 token 预算上限（{per_book}），可在「配置中心-成本护栏」调整"
    return None


def est_tokens(text: str) -> int:
    """token 估算（迭代一修正）：CJK 字符 ≈ 1 token/字，
    其余按空白分词 ≈ 1.3 token/词，比笼统 len/1.5 更贴近主流模型计数。"""
    text = text or ""
    cjk = sum(1 for c in text if "一" <= c <= "鿿")
    other = len(text) - cjk
    latin_words = other // 5 + 1 if other else 0
    return max(1, int(cjk + latin_words * 1.3))

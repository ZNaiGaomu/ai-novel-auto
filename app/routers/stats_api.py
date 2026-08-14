"""统计 API：token 用量（按日/档案/书籍）、成本估算与预算状态。"""
from fastapi import APIRouter

from ..config_store import load_config
from ..usage import load_usage, today_tokens

router = APIRouter(prefix="/api/stats", tags=["stats"])


@router.get("/writing")
def writing_stats():
    """写作统计：各书章节字数分布 + 近30天日更字数（按章节最后保存日期归并）。"""
    from ..storage import list_book_ids, read_json, book_meta_path
    from ..services.book_data import chapter_index

    books = []
    daily: dict[str, int] = {}
    for bid in list_book_ids():
        meta = read_json(book_meta_path(bid), {})
        index = chapter_index(bid)
        words = [c.get("words", 0) for c in index]
        for c in index:
            day = (c.get("updated") or "")[:10]
            if day:
                daily[day] = daily.get(day, 0) + c.get("words", 0)
        books.append({
            "id": bid,
            "name": meta.get("name", bid),
            "chapters": len(index),
            "total": sum(words),
            "target": int(meta.get("target_words") or 0),
            "avg": round(sum(words) / len(words)) if words else 0,
            "max": max(words, default=0),
            "min": min(words, default=0),
        })
    days = sorted(daily.items())[-30:]
    return {"books": books, "daily": days}


@router.get("")
def stats():
    cfg = load_config()
    usage = load_usage()
    profiles = {}
    total_cost = 0.0
    for p in cfg.get("api_profiles", []):
        pid = p["id"]
        price_in = float(p.get("price_in") or 0)    # 元 / 百万 token
        price_out = float(p.get("price_out") or 0)
        bucket = usage.get("by_profile", {}).get(pid, {})
        cost = (bucket.get("in", 0) * price_in + bucket.get("out", 0) * price_out) / 1_000_000
        total_cost += cost
        profiles[pid] = {"name": p.get("name") or p.get("model"),
                         "cost": round(cost, 2),
                         "has_price": bool(price_in or price_out)}
    limits = cfg.get("limits", {})
    return {
        "usage": usage,
        "profiles": profiles,
        "total_cost": round(total_cost, 2),
        "today_tokens": today_tokens(),
        "daily_limit": int(limits.get("daily_token_limit") or 0),
        "per_book_limit": int(limits.get("per_book_token_limit") or 0),
    }

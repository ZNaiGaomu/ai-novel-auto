"""敏感词本地过滤：词表完全由用户在配置中心维护，检测与替换均在本地完成。"""
from ..config_store import load_config


def get_rules() -> list[tuple[str, str | None]]:
    """迭代三：词表支持「词=替换词」离线合规改写；只写词则替换为 *。"""
    rules = []
    cfg = load_config()
    for raw in cfg.get("sensitive_words", []):
        raw = (raw or "").strip()
        if not raw:
            continue
        if "=" in raw:
            word, repl = raw.split("=", 1)
            word, repl = word.strip(), repl.strip()
            if word:
                rules.append((word, repl or None))
        else:
            rules.append((raw, None))
    return rules


def get_words() -> list[str]:
    return [w for w, _ in get_rules()]


def check_text(text: str) -> list[dict]:
    """返回命中的敏感词及次数（带替换预案）。"""
    hits = []
    for w, repl in get_rules():
        count = text.count(w)
        if count:
            hits.append({"word": w, "count": count, "repl": repl or "*" * len(w)})
    return hits


def filter_text(text: str) -> str:
    """离线合规改写：有映射用映射词，无映射替换为 * 号。"""
    for w, repl in get_rules():
        if w in text:
            text = text.replace(w, repl if repl else "*" * len(w))
    return text

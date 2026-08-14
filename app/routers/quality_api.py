"""全书质量扫描 API（v13）：纯本地算法，不耗 token。
1. 章节字数异常（偏离全书平均过多）
2. 跨章重复片段（12 字滑窗命中多章 → 疑似重复桥段/复制粘贴）
3. 专有名词疑似变体（前缀相同尾字不同 → 疑似错写）
"""
from collections import defaultdict

from fastapi import APIRouter, HTTPException

from ..services.book_data import chapter_index, get_chapter, get_glossary

router = APIRouter(prefix="/api/books/{book_id}/quality", tags=["quality"])

SHINGLE = 12          # 重复检测滑窗长度（字）
STEP = 4              # 滑窗步进（降低计算量）
MAX_REPEATS = 20


@router.get("/scan")
def scan(book_id: str):
    index = sorted(chapter_index(book_id), key=lambda c: c["num"])
    if not index:
        raise HTTPException(400, "本书还没有章节")
    texts: dict[int, str] = {}
    for c in index:
        ch = get_chapter(book_id, c["num"])
        if ch:
            texts[c["num"]] = ch["text"]

    # 1. 字数异常
    words = [c.get("words", 0) for c in index]
    avg = sum(words) / len(words)
    word_issues = []
    if len(index) >= 3 and avg > 0:
        for c in index:
            w = c.get("words", 0)
            if w < avg * 0.6:
                word_issues.append({"num": c["num"], "words": w,
                                    "type": "偏短", "detail": f"仅为全书平均（{round(avg)}字）的 {round(w / avg * 100)}%"})
            elif w > avg * 1.8:
                word_issues.append({"num": c["num"], "words": w,
                                    "type": "偏长", "detail": f"达全书平均（{round(avg)}字）的 {round(w / avg * 100)}%"})

    # 2. 跨章重复片段
    seen: dict[str, set[int]] = defaultdict(set)
    for num, text in texts.items():
        clean = "".join(ch for ch in text if not ch.isspace())
        for i in range(0, max(0, len(clean) - SHINGLE), STEP):
            seen[clean[i:i + SHINGLE]].add(num)
    # 相邻滑窗高度重叠：按"章节组合"分组，组内相互重叠的片段只保留一条
    by_group: dict[tuple, list[str]] = defaultdict(list)
    for frag, chs in seen.items():
        if len(chs) >= 2:
            by_group[tuple(sorted(chs))].append(frag)
    repeats = []
    for chs, frags in by_group.items():
        kept: list[str] = []
        for frag in sorted(frags):
            if not any(frag[:SHINGLE // 2] in k or k[:SHINGLE // 2] in frag
                       or frag[-SHINGLE // 2:] in k for k in kept):
                kept.append(frag)
        for frag in kept:
            repeats.append({"fragment": frag, "chapters": list(chs)})
    repeats.sort(key=lambda x: -len(x["chapters"]))
    repeats = repeats[:MAX_REPEATS]

    # 3. 名词疑似变体
    glossary = [t for t in get_glossary(book_id) if len(t) >= 3]
    all_text = "\n".join(texts.values())
    term_issues = []
    for term in glossary:
        prefix = term[:-1]
        idx = 0
        variants: dict[str, int] = defaultdict(int)
        while True:
            pos = all_text.find(prefix, idx)
            if pos < 0:
                break
            nxt = all_text[pos + len(prefix): pos + len(prefix) + 1]
            if nxt and nxt != term[-1] and not nxt.isspace() \
               and "一" <= nxt <= "鿿":
                variants[prefix + nxt] += 1
            idx = pos + 1
        for var, count in variants.items():
            if var not in glossary and count >= 1:
                term_issues.append({"term": term, "variant": var, "count": count})

    return {
        "chapters": len(index),
        "avg_words": round(avg),
        "word_issues": word_issues,
        "repeats": repeats,
        "term_issues": term_issues[:30],
        "healthy": not (word_issues or repeats or term_issues),
    }

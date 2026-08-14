"""本地 RAG：素材切片 + 向量/关键词双模式检索。
配置了 embedding 模型时用向量检索；否则自动降级为关键词检索，功能不中断。"""
import math

from ..ai_client import AIError, embed_texts
from ..config_store import load_config
from ..storage import MATERIAL_CATEGORIES, book_dir, read_json, write_json
from .book_data import list_materials


def _index_path(book_id: str):
    return book_dir(book_id) / "rag" / "index.json"


def _chunk(text: str, size: int, overlap: int) -> list[str]:
    text = (text or "").strip()
    if not text:
        return []
    if len(text) <= size:
        return [text]
    chunks, start = [], 0
    while start < len(text):
        end = min(start + size, len(text))
        # 尽量在句号/换行处断开
        seg = text[start:end]
        if end < len(text):
            cut = max(seg.rfind("\n"), seg.rfind("。"), seg.rfind("！"), seg.rfind("？"))
            if cut > size // 2:
                seg = seg[:cut + 1]
                end = start + len(seg)
        chunks.append(seg.strip())
        if end >= len(text):
            break
        start = max(end - overlap, start + 1)
    return [c for c in chunks if c]


def invalidate_cache(book_id: str) -> None:
    """二批R3：书籍重命名/删除后清掉内存缓存，避免残留与错位。"""
    _idx_cache.pop(book_id, None)
    _gram_cache.pop(book_id, None)


async def build_index(book_id: str) -> dict:
    """重建本书 RAG 索引。返回 {mode, chunks, embedded}。"""
    cfg = load_config()
    rag_cfg = cfg.get("rag", {})
    size = int(rag_cfg.get("chunk_size", 600))
    overlap = int(rag_cfg.get("chunk_overlap", 100))

    chunks: list[dict] = []
    for cat, cname in MATERIAL_CATEGORIES.items():
        for m in list_materials(book_id, cat):
            for i, seg in enumerate(_chunk(m["text"], size, overlap)):
                chunks.append({"id": f"{cat}:{m['file']}:{i}",
                               "cat": cname, "src": m["title"], "text": seg})

    mode = "keyword"
    embedded = 0
    if chunks:
        try:
            batch = 32
            for i in range(0, len(chunks), batch):
                part = chunks[i:i + batch]
                vecs = await embed_texts([c["text"] for c in part], book_id=book_id)
                for c, v in zip(part, vecs):
                    c["vec"] = v
                embedded += len(part)
            mode = "vector"
        except AIError:
            # 未配置 embedding 或调用失败 → 关键词模式
            for c in chunks:
                c.pop("vec", None)
            mode, embedded = "keyword", 0

    index = {"mode": mode, "chunk_count": len(chunks), "chunks": chunks}
    write_json(_index_path(book_id), index)
    return {"mode": mode, "chunks": len(chunks), "embedded": embedded}


def index_info(book_id: str) -> dict:
    idx = read_json(_index_path(book_id), None)
    if not idx:
        return {"exists": False, "mode": "", "chunks": 0}
    return {"exists": True, "mode": idx.get("mode", ""),
            "chunks": idx.get("chunk_count", len(idx.get("chunks", [])))}


def _cosine(a: list[float], b: list[float]) -> float:
    if not a or not b or len(a) != len(b):
        return 0.0
    dot = sum(x * y for x, y in zip(a, b))
    na = math.sqrt(sum(x * x for x in a))
    nb = math.sqrt(sum(y * y for y in b))
    if na == 0 or nb == 0:
        return 0.0
    return dot / (na * nb)


def _query_grams(query: str) -> set[str]:
    """取纯 CJK 二字组（迭代一：过滤标点/空白/英数杂讯）。"""
    grams = set()
    for i in range(len(query) - 1):
        g = query[i:i + 2]
        if all("一" <= c <= "鿿" for c in g):
            grams.add(g)
    return grams


# 迭代三：关键词检索升级 —— 倒排 gram 索引（内存缓存）+ IDF 加权。
# 罕见词权重高、"他说""看着"这类高频词权重趋近 0，十万字级素材匹配显著更准；
# 索引按 (book, 文件修改时间) 缓存，重复检索不再全量扫描。
import math as _math

_gram_cache: dict = {}


def _build_gram_index(book_id: str, idx: dict):
    chunks = idx.get("chunks", [])
    n = max(1, len(chunks))
    postings: dict[str, dict[int, int]] = {}
    for ci, c in enumerate(chunks):
        text = c.get("text", "")
        for i in range(len(text) - 1):
            g = text[i:i + 2]
            if all("一" <= ch <= "鿿" for ch in g):
                postings.setdefault(g, {}).setdefault(ci, 0)
                postings[g][ci] += 1
    idf = {g: _math.log(1 + n / len(docs)) for g, docs in postings.items()}
    return {"postings": postings, "idf": idf, "n": n}


def _gram_index(book_id: str, idx: dict):
    try:
        mtime = _index_path(book_id).stat().st_mtime
    except OSError:
        mtime = 0
    key = (book_id, mtime)
    cached = _gram_cache.get(book_id)
    if cached and cached[0] == key:
        return cached[1]
    built = _build_gram_index(book_id, idx)
    _gram_cache.pop(book_id, None)
    _gram_cache[book_id] = (key, built)
    _evict_if_full(_gram_cache)
    return built


def _keyword_scores(book_id: str, idx: dict, query: str) -> list[tuple[float, dict]]:
    grams = _query_grams(query)
    chunks = idx.get("chunks", [])
    if not grams or not chunks:
        return []
    gi = _gram_index(book_id, idx)
    acc: dict[int, float] = {}
    for g in grams:
        docs = gi["postings"].get(g)
        if not docs:
            continue
        w = gi["idf"].get(g, 1.0)
        for ci, tf in docs.items():
            acc[ci] = acc.get(ci, 0.0) + w * (1 + _math.log(tf))
    scored = []
    for ci, s in acc.items():
        length_norm = 1 + len(chunks[ci].get("text", "")) / 800
        scored.append((s / length_norm, chunks[ci]))
    return scored


# R5：RAG 索引解析结果内存缓存（含向量时文件可达数 MB，
# 此前每次检索都全量读盘+反序列化；按 mtime 失效，重建索引后自动刷新）
_idx_cache: dict = {}


_CACHE_MAX_BOOKS = 8   # 二批R4：缓存上限（含向量的索引单本可达数MB，防长跑内存无界增长）


def _evict_if_full(cache: dict):
    while len(cache) > _CACHE_MAX_BOOKS:
        cache.pop(next(iter(cache)))   # dict 保序 → 淘汰最早加入的


def _load_index_cached(book_id: str):
    path = _index_path(book_id)
    try:
        mtime = path.stat().st_mtime
    except OSError:
        return None
    cached = _idx_cache.get(book_id)
    if cached and cached[0] == mtime:
        return cached[1]
    idx = read_json(path, None)
    _idx_cache.pop(book_id, None)
    _idx_cache[book_id] = (mtime, idx)
    _evict_if_full(_idx_cache)
    return idx


async def search(book_id: str, query: str, top_k: int | None = None) -> list[dict]:
    idx = _load_index_cached(book_id)
    if not idx or not idx.get("chunks"):
        return []
    cfg = load_config()
    k = top_k or int(cfg.get("rag", {}).get("top_k", 6))
    chunks = idx["chunks"]
    query = (query or "").strip()
    if not query:
        return []

    scored: list[tuple[float, dict]] = []
    if idx.get("mode") == "vector":
        try:
            qvec = (await embed_texts([query[:1500]], book_id=book_id))[0]
            scored = [(_cosine(qvec, c.get("vec") or []), c) for c in chunks]
        except AIError:
            scored = []
    if not scored:
        scored = _keyword_scores(book_id, idx, query)

    scored.sort(key=lambda x: x[0], reverse=True)
    return [{"score": round(s, 4), "cat": c["cat"], "src": c["src"], "text": c["text"]}
            for s, c in scored[:k] if s > 0]

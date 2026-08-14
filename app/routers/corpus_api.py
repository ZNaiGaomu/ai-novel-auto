"""小说学习引擎 API（v23）：
语料库（跨书共享）批量导入参考小说 → 本地统计分析 → AI 提炼「文风卡」→ 一键用于任意书籍。
"""
import re
import time
import uuid
from collections import Counter

from fastapi import APIRouter, Body, File, HTTPException, UploadFile

from ..ai_client import AIError, chat
from ..storage import DATA_DIR, read_json, read_text, sanitize_name, write_json, write_text
from ..services.book_data import save_material

router = APIRouter(prefix="/api/corpus", tags=["corpus"])

CORPUS_DIR = DATA_DIR / "corpus"
MAX_UPLOAD = 20 * 1024 * 1024  # 20MB

STOPWORDS = set("的了在是我他她它你们这那有和就不人都一也上到说着去过要么与很没自己"
                "什么一个我们他们没有知道现在这个那个但是因为所以如果只是还是就是"
                "起来出来一样时候可以这样怎么已经不是看着眼睛突然然后")


def _index_path():
    return CORPUS_DIR / "index.json"


def _load_index() -> list[dict]:
    return read_json(_index_path(), [])


def _save_index(items: list[dict]):
    write_json(_index_path(), items)


def _text_path(cid: str):
    return CORPUS_DIR / f"{cid}.txt"


@router.get("")
def list_corpus():
    return {"items": _load_index()}


def _add_novel(title: str, text: str) -> dict:
    CORPUS_DIR.mkdir(parents=True, exist_ok=True)
    cid = uuid.uuid4().hex[:10]
    write_text(_text_path(cid), text)
    items = _load_index()
    entry = {"id": cid, "title": sanitize_name(title) or f"未命名_{cid}",
             "words": len(text), "added": time.strftime("%Y-%m-%d %H:%M"),
             "style_card": ""}
    items.insert(0, entry)
    _save_index(items)
    return entry


@router.post("/upload")
async def upload_novel(file: UploadFile = File(...)):
    raw = await file.read()
    if len(raw) > MAX_UPLOAD:
        raise HTTPException(400, "文件超过 20MB 限制")
    text = None
    for enc in ("utf-8", "gb18030", "utf-16"):
        try:
            text = raw.decode(enc)
            break
        except (UnicodeDecodeError, ValueError):
            continue
    if text is None:
        raise HTTPException(400, "无法识别文件编码（支持 UTF-8 / GBK / UTF-16）")
    if len(text.strip()) < 500:
        raise HTTPException(400, "文本太短（至少 500 字才有学习价值）")
    title = (file.filename or "参考小说").rsplit(".", 1)[0]
    return {"ok": True, **_add_novel(title, text)}


@router.post("/paste")
def paste_novel(body: dict = Body(...)):
    text = body.get("text") or ""
    if len(text.strip()) < 500:
        raise HTTPException(400, "文本太短（至少 500 字）")
    return {"ok": True, **_add_novel(body.get("title") or "粘贴文本", text)}


@router.delete("/{cid}")
def delete_novel(cid: str):
    items = [x for x in _load_index() if x["id"] != cid]
    _save_index(items)
    p = _text_path(cid)
    if p.exists():
        p.unlink()
    return {"ok": True}


def _get_entry(cid: str) -> dict:
    entry = next((x for x in _load_index() if x["id"] == cid), None)
    if not entry:
        raise HTTPException(404, "语料不存在")
    return entry


def _analyze_text(text: str) -> dict:
    """对任意文本做本地风格统计（v24 抽取复用：语料/书籍对比共用）。"""
    # 句子切分
    sentences = [s for s in re.split(r"[。！？…]+", text) if s.strip()]
    slens = [len(s.strip()) for s in sentences if s.strip()]
    slens_sorted = sorted(slens)
    median = slens_sorted[len(slens_sorted) // 2] if slens_sorted else 0
    dist = {"短句(≤10字)": sum(1 for x in slens if x <= 10),
            "中句(11-25字)": sum(1 for x in slens if 10 < x <= 25),
            "长句(26-50字)": sum(1 for x in slens if 25 < x <= 50),
            "超长句(>50字)": sum(1 for x in slens if x > 50)}
    total_s = max(1, len(slens))
    dist_pct = {k: round(v / total_s * 100) for k, v in dist.items()}

    # 对话占比（中文引号内字符 / 总字符）
    dialogue_chars = sum(len(m) for m in re.findall(r"[“\"]([^”\"]{1,200})[”\"]", text))
    dialogue_pct = round(dialogue_chars / max(1, len(text)) * 100)

    # 段落
    paras = [p for p in text.split("\n") if p.strip()]
    para_avg = round(sum(len(p) for p in paras) / max(1, len(paras)))

    # 高频词（2-3 字滑窗，去停用词）
    clean = re.sub(r"[^一-鿿]", "", text)
    counter: Counter = Counter()
    for n in (2, 3):
        for i in range(0, len(clean) - n, 2):
            w = clean[i:i + n]
            if not any(c in STOPWORDS for c in w):
                counter[w] += 1
    top_words = [{"word": w, "count": c} for w, c in counter.most_common(60)
                 if c >= 5][:30]

    return {
        "words": len(text),
        "sentences": len(slens),
        "avg_sentence": round(sum(slens) / total_s, 1),
        "median_sentence": median,
        "sentence_dist": dist_pct,
        "dialogue_pct": dialogue_pct,
        "para_avg": para_avg,
        "top_words": top_words,
    }


@router.get("/{cid}/analyze")
def analyze_local(cid: str):
    """本地统计分析：句长分布、对话占比、段落长度、高频词。零 token。"""
    _get_entry(cid)
    text = read_text(_text_path(cid))
    if not text:
        raise HTTPException(400, "语料内容为空")
    return _analyze_text(text)


@router.get("/{cid}/compare")
def compare_with_book(cid: str, book_id: str):
    """我的书 vs 参考语料：同一套本地统计并排对比。"""
    from ..services.book_data import chapter_index, get_chapter
    entry = _get_entry(cid)
    corpus_text = read_text(_text_path(cid))
    parts = []
    for c in sorted(chapter_index(book_id), key=lambda x: x["num"]):
        ch = get_chapter(book_id, c["num"])
        if ch:
            parts.append(ch["text"])
    book_text = "\n".join(parts)
    if len(book_text.strip()) < 200:
        raise HTTPException(400, "你的书正文太少（至少 200 字）无法对比")
    return {"corpus_title": entry["title"],
            "corpus": _analyze_text(corpus_text),
            "book": _analyze_text(book_text)}


STYLE_CARD_SYSTEM = """你是文学风格分析专家。你的任务是从小说样本中提炼出可供 AI 模仿的写作风格规则。
输出必须具体、可执行（"多用XX句式""对话占比约XX"），拒绝空泛形容。用 Markdown 输出。"""


def _sample_text(text: str, budget: int = 9000) -> str:
    """取开头/中段/后段三个样本片段。"""
    n = len(text)
    if n <= budget:
        return text
    piece = budget // 3
    return (text[:piece] + "\n\n……（中段样本）……\n\n"
            + text[n // 2: n // 2 + piece] + "\n\n……（后段样本）……\n\n"
            + text[-piece:])


@router.post("/{cid}/style-card")
async def build_style_card(cid: str):
    """AI 深度学习：生成结构化文风卡并保存。"""
    entry = _get_entry(cid)
    text = read_text(_text_path(cid))
    stats = analyze_local(cid)
    prompt = f"""请精读以下小说《{entry['title']}》的样本与统计数据，产出一张「文风卡」，
供另一部小说的 AI 写作时模仿其文风（只学文风，不抄情节）。严格按以下结构输出：

# 文风卡：{entry['title']}
## 一、整体风格画像（3-5 句）
## 二、句式特征（句长节奏、常用句型、段落组织，结合统计数据给出模仿参数）
## 三、叙事视角与距离（人称、贴脸程度、心理描写方式）
## 四、对话风格（占比、语气、潜台词习惯）
## 五、描写手法（环境/动作/情绪的典型写法，举 2-3 个原文短例）
## 六、开头与钩子习惯
## 七、模仿要点清单（给 AI 的 8-10 条可执行指令）

【本地统计】总字数 {stats['words']}；平均句长 {stats['avg_sentence']} 字（中位 {stats['median_sentence']}）；
句长分布 {stats['sentence_dist']}；对话占比约 {stats['dialogue_pct']}%；平均段长 {stats['para_avg']} 字。

【小说样本】
{_sample_text(text)}"""
    try:
        card, _usage = await chat("outline", STYLE_CARD_SYSTEM,
                                  [{"role": "user", "content": prompt}],
                                  temperature=0.4, max_tokens=3000)
    except AIError as e:
        raise HTTPException(400, str(e))
    if not card.strip():
        raise HTTPException(400, "模型返回空内容")
    items = _load_index()
    for x in items:
        if x["id"] == cid:
            x["style_card"] = card
            x["card_time"] = time.strftime("%Y-%m-%d %H:%M")
    _save_index(items)
    return {"ok": True, "card": card}


@router.get("/{cid}/style-card")
def get_style_card(cid: str):
    entry = _get_entry(cid)
    return {"card": entry.get("style_card") or "", "title": entry["title"]}


@router.post("/{cid}/to-book")
def apply_to_book(cid: str, body: dict = Body(...)):
    """把文风卡 + 原文摘选送入某本书的参考范文库（写作时可被注入/检索）。"""
    book_id = body.get("book_id")
    if not book_id:
        raise HTTPException(400, "请指定书籍")
    from ..storage import book_exists
    if not book_exists(book_id):
        raise HTTPException(404, f"书籍不存在：{book_id}")  # 二批R3：防注入到幽灵目录
    entry = _get_entry(cid)
    card = entry.get("style_card") or ""
    if not card:
        raise HTTPException(400, "请先生成文风卡")
    text = read_text(_text_path(cid))
    excerpt = _sample_text(text, 4000)
    save_material(book_id, "references", f"文风卡_{entry['title']}", card)
    if body.get("with_excerpt", True):
        save_material(book_id, "references", f"文风样本_{entry['title']}", excerpt)
    return {"ok": True}

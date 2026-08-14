"""书籍数据读写：素材、章节、摘要、状态、名词表、写作圣经的统一访问层。"""
import time

from ..storage import (MATERIAL_CATEGORIES, backup_chapter, book_dir,
                       chapter_index_path, chapter_path, path_lock, read_json,
                       read_text, sanitize_name, write_json, write_text)


# ---------------- 素材 ----------------

def list_materials(book_id: str, category: str) -> list[dict]:
    if category not in MATERIAL_CATEGORIES:
        return []
    folder = book_dir(book_id) / category
    if not folder.exists():
        return []
    index = read_json(folder / "index.json", {})
    items = []
    for f in sorted(folder.glob("*.md")):
        meta = index.get(f.name, {})
        text = read_text(f)
        items.append({
            "file": f.name,
            "title": f.stem,
            "tags": meta.get("tags", []),
            "words": len(text),
            "updated": meta.get("updated", ""),
            "text": text,
        })
    return items


def save_material(book_id: str, category: str, title: str, text: str,
                  tags: list[str] | None = None, old_file: str | None = None) -> dict:
    folder = book_dir(book_id) / category
    folder.mkdir(parents=True, exist_ok=True)
    index = read_json(folder / "index.json", {})
    if old_file and old_file != sanitize_name(title) + ".md":
        old_path = folder / old_file
        if old_path.exists():
            old_path.unlink()
        index.pop(old_file, None)
    fname = sanitize_name(title) + ".md"
    write_text(folder / fname, text)
    index[fname] = {"tags": tags or [], "updated": time.strftime("%Y-%m-%d %H:%M")}
    write_json(folder / "index.json", index)
    return {"file": fname, "title": title}


def delete_material(book_id: str, category: str, file: str) -> None:
    folder = book_dir(book_id) / category
    path = folder / sanitize_name(file)
    if path.exists() and path.suffix == ".md":
        path.unlink()
    index = read_json(folder / "index.json", {})
    index.pop(file, None)
    write_json(folder / "index.json", index)


def materials_brief(book_id: str, per_item: int = 400, total: int = 4000) -> str:
    """给大纲生成用的素材速览。"""
    parts = []
    for cat, cname in MATERIAL_CATEGORIES.items():
        for m in list_materials(book_id, cat):
            parts.append(f"◆[{cname}] {m['title']}：{m['text'][:per_item]}")
    return "\n".join(parts)[:total]


# ---------------- 章节 ----------------

def chapter_index(book_id: str) -> list[dict]:
    return read_json(chapter_index_path(book_id), [])


def _save_chapter_index(book_id: str, index: list[dict]) -> None:
    write_json(chapter_index_path(book_id), sorted(index, key=lambda c: c["num"]))


def get_chapter(book_id: str, num: int) -> dict | None:
    for c in chapter_index(book_id):
        if c["num"] == num:
            text = read_text(chapter_path(book_id, num))
            return {**c, "text": text}
    return None


def save_chapter(book_id: str, num: int, title: str, text: str) -> dict:
    backup_chapter(book_id, num)
    write_text(chapter_path(book_id, num), text)
    # R1：索引"读-改-写"整段持锁，批量任务与手动保存并发时不再互相吞掉条目
    with path_lock(chapter_index_path(book_id)):
        index = [c for c in chapter_index(book_id) if c["num"] != num]
        entry = {"num": num, "title": title or f"第{num}章",
                 "words": len(text), "updated": time.strftime("%Y-%m-%d %H:%M")}
        index.append(entry)
        _save_chapter_index(book_id, index)
    return entry


def delete_chapter(book_id: str, num: int) -> None:
    backup_chapter(book_id, num)
    path = chapter_path(book_id, num)
    if path.exists():
        path.unlink()
    with path_lock(chapter_index_path(book_id)):
        index = [c for c in chapter_index(book_id) if c["num"] != num]
        _save_chapter_index(book_id, index)


def next_chapter_num(book_id: str) -> int:
    index = chapter_index(book_id)
    return (max((c["num"] for c in index), default=0)) + 1


def total_words(book_id: str) -> int:
    return sum(c.get("words", 0) for c in chapter_index(book_id))


def chapter_history(book_id: str, num: int) -> list[str]:
    hist = book_dir(book_id) / "chapters" / "history" / f"{num:04d}"
    if not hist.exists():
        return []
    return sorted((f.name for f in hist.glob("*.txt")), reverse=True)


def read_history_version(book_id: str, num: int, fname: str) -> str:
    path = book_dir(book_id) / "chapters" / "history" / f"{num:04d}" / sanitize_name(fname)
    return read_text(path)


# ---------------- 摘要 / 状态 / 名词表 / 写作圣经 ----------------

def summaries_path(book_id: str):
    return book_dir(book_id) / "summaries" / "summaries.json"


def get_summaries(book_id: str) -> dict:
    return read_json(summaries_path(book_id), {})


def save_summary(book_id: str, num: int, data: dict) -> None:
    all_s = get_summaries(book_id)
    all_s[str(num)] = data
    write_json(summaries_path(book_id), all_s)


def state_path(book_id: str):
    return book_dir(book_id) / "summaries" / "state.json"


def get_state(book_id: str) -> dict:
    return read_json(state_path(book_id), {
        "characters": {}, "foreshadows": [], "timeline": [], "last_chapter": 0,
    })


def save_state(book_id: str, state: dict) -> None:
    write_json(state_path(book_id), state)


def glossary_path(book_id: str):
    return book_dir(book_id) / "summaries" / "glossary.json"


def get_glossary(book_id: str) -> list[str]:
    return read_json(glossary_path(book_id), [])


def save_glossary(book_id: str, terms: list[str]) -> None:
    seen, result = set(), []
    for t in terms:
        t = (t or "").strip()
        if t and t not in seen:
            seen.add(t)
            result.append(t)
    write_json(glossary_path(book_id), result)


def get_bible(book_id: str) -> str:
    return read_text(book_dir(book_id) / "notebooklm" / "bible.md")


def save_bible(book_id: str, text: str) -> None:
    write_text(book_dir(book_id) / "notebooklm" / "bible.md", text)

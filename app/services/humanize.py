"""拟人化处理（迭代三）：纯本地文本变换，模拟真人写作的句式波动与自然断句。
不调用 AI、不改剧情用词，只调整节奏形态；同一输入结果确定（内容哈希做随机种子）。"""
import hashlib
import random
import re

# AI 高频套话 → 更口语的等价替换（不改变语义）
CLICHES = {
    "与此同时": "同一时刻",
    "值得注意的是": "要紧的是",
    "毫无疑问": "没得说",
    "紧接着": "跟着",
    "不禁": "忍不住",
    "顿时": "一下子",
    "仿佛": "像是",
    "似乎": "好像",
}


def _rng(text: str) -> random.Random:
    seed = int(hashlib.md5(text.encode("utf-8")).hexdigest()[:8], 16)
    return random.Random(seed)


def humanize(text: str) -> str:
    if not (text or "").strip():
        return text
    rng = _rng(text)

    # 1) 套话替换：每处约 60% 概率替换，保留一部分避免过度均质
    for src, dst in CLICHES.items():
        parts = text.split(src)
        if len(parts) > 1:
            out = parts[0]
            for seg in parts[1:]:
                out += (dst if rng.random() < 0.6 else src) + seg
            text = out

    # 2) 超长句拆分：>60 字且含 2+ 个逗号的句子，把中段某个逗号升级为句号
    def split_long(m):
        s = m.group(0)
        if len(s) < 60:
            return s
        commas = [i for i, ch in enumerate(s) if ch == "，"]
        if len(commas) < 2:
            return s
        cut = commas[len(commas) // 2]
        if rng.random() < 0.7:
            return s[:cut] + "。" + s[cut + 1:]
        return s
    text = re.sub(r"[^。！？\n]+[。！？]", split_long, text)

    # 3) 段落节奏波动：把连续 3 个以上句子的长段，随机在句界拆出短段
    paras = text.split("\n")
    out_paras = []
    for p in paras:
        sentences = re.findall(r"[^。！？]+[。！？]?", p)
        if len(sentences) >= 5 and len(p) > 160 and rng.random() < 0.6:
            cut = rng.randint(2, len(sentences) - 2)
            out_paras.append("".join(sentences[:cut]).strip())
            out_paras.append("".join(sentences[cut:]).strip())
        else:
            out_paras.append(p)
    return "\n".join(x for x in out_paras if x is not None)

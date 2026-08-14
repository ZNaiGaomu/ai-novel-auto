/* 资料理解：NotebookLM 桥接 + 本地 RAG + 剧情状态机/名词表查看 */
window.Pages = window.Pages || {};

Pages.knowledge = {
  async render(main) {
    if (!App.requireBook()) return;
    const bid = encodeURIComponent(App.currentBook);
    main.innerHTML = `
      <h2 class="page-title">🧠 资料理解 <span class="muted">《${esc(App.book()?.name || '')}》</span></h2>
      <div class="page-sub">两条路线：全自动本地 RAG 检索 ＋ NotebookLM 深度精读（半自动桥接）</div>
      <div class="grid2">
        <div class="card">
          <h3>📡 本地 RAG 索引（全自动）</h3>
          <p class="muted">把全部素材切片入库；写章节时自动检索最相关设定注入。配置了「向量检索」模型走向量模式，否则自动降级关键词模式。</p>
          <div id="ragInfo" class="muted" style="margin:10px 0">加载中…</div>
          <div class="row">
            <button class="btn" id="btnRebuild">🔄 重建索引</button>
          </div>
          <hr class="sep">
          <label class="f">检索测试</label>
          <div class="row">
            <input id="ragQuery" placeholder="输入剧情关键词试试检索效果" style="flex:1">
            <button class="btn ghost small" id="btnSearch">搜索</button>
          </div>
          <div id="ragResults"></div>
        </div>
        <div class="card">
          <h3>📔 NotebookLM 桥接（三步走）</h3>
          <p class="muted"><b>第1步</b>：导出资料包 → 上传到 notebooklm.google.com<br>
          <b>第2步</b>：复制精读指令发给 NotebookLM，让它产出《写作圣经》<br>
          <b>第3步</b>：把结果粘贴回来，此后每次写作自动注入</p>
          <div class="row" style="margin:10px 0">
            <button class="btn" id="btnExportPack">① 导出资料包</button>
            <button class="btn ghost" id="btnCopyInstr">② 复制精读指令</button>
            <button class="btn ghost" id="btnImportBible">③ 粘贴写作圣经</button>
          </div>
          <div id="bibleStatus" class="muted"></div>
        </div>
      </div>
      <div class="card">
        <h3>🧭 剧情状态机（每次「归档摘要」后自动更新）</h3>
        <div id="stateView" class="muted">加载中…</div>
      </div>
      <div class="card">
        <div class="row"><h3 style="margin:0;flex:1">🕸 人物关系图谱</h3></div>
        <div class="grid2" style="margin-top:8px">
          <div id="relGraph" style="min-height:280px"></div>
          <div>
            <div id="relList"></div>
            <hr class="sep">
            <div class="row">
              <select id="relA" style="width:110px"></select>
              <select id="relType" style="width:90px"></select>
              <select id="relB" style="width:110px"></select>
            </div>
            <div class="row" style="margin-top:8px">
              <input id="relLabel" placeholder="备注（如：宿敌，曾同门）" style="flex:1">
              <button class="btn small" id="relAdd">＋ 添加关系</button>
            </div>
          </div>
        </div>
      </div>
      <div class="card">
        <div class="row"><h3 style="margin:0;flex:1">🧪 全书质量扫描 <span class="muted">纯本地算法，不耗 token</span></h3>
          <button class="btn" id="btnQScan">开始扫描</button></div>
        <div id="qScanResult" style="margin-top:10px"><p class="muted">检查三类问题：章节字数异常 / 跨章重复片段（疑似重复桥段）/ 专有名词疑似错写变体</p></div>
      </div>`;

    $('#btnQScan').onclick = async () => {
      const box = $('#qScanResult');
      box.innerHTML = '<p class="muted">扫描中…</p>';
      try {
        const r = await api(`/api/books/${bid}/quality/scan`);
        if (r.healthy) {
          box.innerHTML = `<p class="badge-ok">✅ ${r.chapters} 章（平均 ${fmtNum(r.avg_words)} 字/章）未发现问题</p>`;
          return;
        }
        box.innerHTML = `
          <p class="muted">${r.chapters} 章 · 平均 ${fmtNum(r.avg_words)} 字/章</p>
          ${r.word_issues.length ? `<h3 style="margin-top:10px">字数异常（${r.word_issues.length}）</h3>
            ${r.word_issues.map(i => `<p style="margin-top:4px">· 第${i.num}章 <b class="badge-warn">${i.type}</b>：${fmtNum(i.words)} 字，${esc(i.detail)}</p>`).join('')}` : ''}
          ${r.repeats.length ? `<h3 style="margin-top:10px">跨章重复片段（${r.repeats.length}）</h3>
            ${r.repeats.map(x => `<p style="margin-top:4px">· 「${esc(x.fragment)}…」出现于第 ${x.chapters.join('、')} 章</p>`).join('')}` : ''}
          ${r.term_issues.length ? `<h3 style="margin-top:10px">名词疑似错写（${r.term_issues.length}）</h3>
            ${r.term_issues.map(t => `<p style="margin-top:4px">· 名词表「${esc(t.term)}」→ 正文出现「<b class="badge-err">${esc(t.variant)}</b>」×${t.count}（可用写作台查找替换修正）</p>`).join('')}` : ''}`;
      } catch (e) { box.innerHTML = `<p class="badge-err">${esc(e.message)}</p>`; }
    };

    $('#btnRebuild').onclick = async () => {
      toast('重建索引中（素材多时需要一点时间）……');
      try {
        const r = await api(`/api/books/${bid}/rag/rebuild`, { method: 'POST' });
        toast(`索引完成：${r.chunks} 个切片，模式=${r.mode === 'vector' ? '向量检索' : '关键词检索'}`, 'ok', 5000);
        this.loadRagInfo();
      } catch (e) { toast(e.message, 'err', 6000); }
    };
    $('#btnSearch').onclick = async () => {
      const q = $('#ragQuery').value.trim();
      if (!q) return;
      try {
        const r = await api(`/api/books/${bid}/rag/search`, { method: 'POST', body: { query: q } });
        $('#ragResults').innerHTML = r.hits.length
          ? r.hits.map(h => `<div class="card" style="margin:8px 0 0"><b>[${esc(h.cat)}·${esc(h.src)}]</b> <span class="muted">${h.score}</span><br>${esc(h.text.slice(0, 200))}…</div>`).join('')
          : '<p class="muted" style="margin-top:8px">无命中（先重建索引，或换关键词）</p>';
      } catch (e) { toast(e.message, 'err'); }
    };
    $('#btnExportPack').onclick = async () => {
      try {
        const r = await api(`/api/books/${bid}/notebooklm/export`, { method: 'POST', body: {} });
        openModal('资料包已生成', `
          <p>共 ${fmtNum(r.words)} 字，已保存到书籍文件夹 notebooklm/ 下。</p>
          <p class="muted">${esc(r.path)}</p>
          <p style="margin-top:8px">下载后上传到 <a href="https://notebooklm.google.com" target="_blank" style="color:var(--accent)">notebooklm.google.com</a> 作为来源。</p>`,
          [{ label: '下载资料包', onClick: () => window.open(`/api/books/${bid}/notebooklm/export/${encodeURIComponent(r.file)}`) }]);
      } catch (e) { toast(e.message, 'err'); }
    };
    $('#btnCopyInstr').onclick = async () => {
      const r = await api(`/api/books/${bid}/notebooklm/instructions`);
      copyText(r.instructions);
    };
    $('#btnImportBible').onclick = () => {
      openModal('粘贴 NotebookLM 产出的《写作圣经》', `
        <textarea id="bibleText" rows="14" placeholder="把 NotebookLM 输出的完整《写作圣经》粘贴到这里……"></textarea>`,
        [{ label: '导入', onClick: async (mask, close) => {
          const text = $('#bibleText', mask).value.trim();
          if (!text) return toast('内容为空', 'warn');
          try {
            const r = await api(`/api/books/${bid}/notebooklm/bible`, { method: 'PUT', body: { text } });
            close();
            toast(`写作圣经已导入（${fmtNum(r.words)} 字，自动合并 ${r.terms_merged} 个专有名词）`, 'ok', 5000);
            this.loadBible();
          } catch (e) { toast(e.message, 'err'); }
        } }]);
    };

    this.loadRagInfo();
    this.loadBible();
    this.loadState();
    this.loadRelations();
  },

  async loadRelations() {
    const bid = encodeURIComponent(App.currentBook);
    let rels, chars;
    try {
      [rels, chars] = await Promise.all([
        api(`/api/books/${bid}/relations`),
        api(`/api/books/${bid}/materials/characters`)]);
    } catch (e) { return; }
    const names = [...new Set([
      ...chars.items.map(m => m.title),
      ...rels.relations.flatMap(r => [r.a, r.b])])];
    const opts = names.map(n => `<option>${esc(n)}</option>`).join('');
    $('#relA').innerHTML = opts || '<option value="">（先建人物）</option>';
    $('#relB').innerHTML = opts || '<option value="">（先建人物）</option>';
    $('#relType').innerHTML = rels.types.map(t => `<option>${t}</option>`).join('');

    // 关系清单
    $('#relList').innerHTML = rels.relations.length
      ? rels.relations.map(r => `
        <p style="margin-top:6px">${esc(r.a)} <span class="tag">${esc(r.type)}</span> ${esc(r.b)}
          <span class="muted">${esc(r.label || '')}</span>
          <button class="btn small ghost rel-del" data-id="${r.id}">删</button></p>`).join('')
      : '<p class="muted">暂无关系，从下方添加</p>';
    $all('.rel-del').forEach(b => b.onclick = async () => {
      await api(`/api/books/${bid}/relations/${b.dataset.id}`, { method: 'DELETE' });
      this.loadRelations();
    });
    $('#relAdd').onclick = async () => {
      const a = $('#relA').value, b2 = $('#relB').value;
      if (!a || !b2) return toast('先在素材库人物库建人物', 'warn');
      if (a === b2) return toast('请选择两个不同人物', 'warn');
      try {
        await api(`/api/books/${bid}/relations`, { method: 'POST', body: {
          a, b: b2, type: $('#relType').value, label: $('#relLabel').value.trim() } });
        $('#relLabel').value = '';
        this.loadRelations();
      } catch (e) { toast(e.message, 'err'); }
    };

    // SVG 圆形布局图谱
    const graphNames = [...new Set(rels.relations.flatMap(r => [r.a, r.b]))];
    if (!graphNames.length) {
      $('#relGraph').innerHTML = '<p class="muted" style="padding:30px 10px">添加关系后此处生成图谱</p>';
      return;
    }
    const W = 420, H = 300, cx = W / 2, cy = H / 2, R = Math.min(W, H) / 2 - 40;
    const pos = {};
    graphNames.forEach((n, i) => {
      const ang = (i / graphNames.length) * Math.PI * 2 - Math.PI / 2;
      pos[n] = { x: cx + R * Math.cos(ang), y: cy + R * Math.sin(ang) };
    });
    const typeColor = { '盟友': 'var(--ok)', '敌对': 'var(--err)', '亲情': 'var(--warn)',
                        '爱情': '#ef7f96', '主从': 'var(--accent)', '师徒': '#a97fe8', '复杂': 'var(--muted)' };
    const edges = rels.relations.map(r => {
      const p1 = pos[r.a], p2 = pos[r.b];
      const mx = (p1.x + p2.x) / 2, my = (p1.y + p2.y) / 2;
      const color = typeColor[r.type] || 'var(--muted)';
      return `<line x1="${p1.x}" y1="${p1.y}" x2="${p2.x}" y2="${p2.y}" stroke="${color}" stroke-width="1.6" opacity="0.75"/>
        <text x="${mx}" y="${my - 4}" fill="${color}" font-size="10" text-anchor="middle">${esc(r.type)}${r.label ? '·' + esc(r.label.slice(0, 6)) : ''}</text>`;
    }).join('');
    const nodes = graphNames.map(n => {
      const p = pos[n];
      return `<circle cx="${p.x}" cy="${p.y}" r="17" fill="var(--bg3)" stroke="var(--accent)" stroke-width="1.5"/>
        <text x="${p.x}" y="${p.y + 4}" fill="var(--text)" font-size="11" text-anchor="middle">${esc(n.slice(0, 3))}</text>`;
    }).join('');
    $('#relGraph').innerHTML = `<svg viewBox="0 0 ${W} ${H}" style="width:100%;max-height:300px">${edges}${nodes}</svg>`;
  },

  async loadRagInfo() {
    const bid = encodeURIComponent(App.currentBook);
    try {
      const r = await api(`/api/books/${bid}/rag`);
      $('#ragInfo').innerHTML = r.exists
        ? `当前索引：<b class="badge-ok">${r.chunks} 个切片</b> · 模式：${r.mode === 'vector' ? '向量检索' : '关键词检索'}`
        : '尚未建立索引 —— 上传素材后点击「重建索引」';
    } catch (_) {}
  },

  async loadBible() {
    const bid = encodeURIComponent(App.currentBook);
    try {
      const r = await api(`/api/books/${bid}/notebooklm/bible`);
      const el = $('#bibleStatus');
      const editBtn = `<button class="btn ghost small" id="btnEditBible" style="margin-left:8px">${r.bible ? '查看 / 编辑' : '手写一份'}</button>`;
      el.innerHTML = (r.bible
        ? `✅ 已导入写作圣经（${fmtNum(r.bible.length)} 字），写作时自动注入`
        : '尚未导入写作圣经（也可以不走 NotebookLM，直接手写）') + editBtn;
      $('#btnEditBible').onclick = () => {
        const mask = openModal('写作圣经（保存后立即生效）', `
          <textarea id="bibleEditor" rows="18" placeholder="文风规则、人物行为约束、剧情红线、专有名词……">${esc(r.bible || '')}</textarea>`,
          [{ label: '保存', onClick: async (m, close) => {
            const text = $('#bibleEditor', m).value.trim();
            if (!text) return toast('内容为空', 'warn');
            try {
              const res = await api(`/api/books/${encodeURIComponent(App.currentBook)}/notebooklm/bible`, { method: 'PUT', body: { text } });
              close();
              toast(`已保存（自动合并 ${res.terms_merged} 个专有名词）`, 'ok');
              this.loadBible();
              this.loadState();
            } catch (e) { toast(e.message, 'err'); }
          } }]);
        $('.modal', mask).classList.add('wide');
      };
    } catch (_) {}
  },

  async loadState() {
    const bid = encodeURIComponent(App.currentBook);
    let r;
    try { r = await api(`/api/books/${bid}/state`); }
    catch (e) { $('#stateView').textContent = '加载失败：' + e.message; return; }
    const s = r.state;
    const save = async () => {
      await api(`/api/books/${bid}/state`, { method: 'PUT', body: { state: s, glossary: r.glossary } });
      this.loadState();
    };
    const chars = Object.entries(s.characters || {});
    const pending = (s.foreshadows || []).filter(f => !f.resolved);
    const resolved = (s.foreshadows || []).filter(f => f.resolved);
    const timeline = (s.timeline || []).slice(-8);
    $('#stateView').innerHTML = `
      <div class="grid3">
        <div>
          <b>人物状态（${chars.length}）</b> <span class="muted">点击可改</span>
          ${chars.map(([n, st]) => `<p style="margin-top:6px;cursor:pointer" class="st-char" data-n="${esc(n)}"><b>${esc(n)}</b>：<span class="muted">${esc(st)}</span></p>`).join('') || '<p class="muted">暂无（归档摘要后自动生成）</p>'}
        </div>
        <div>
          <b>未回收伏笔（${pending.length}）</b>
          ${pending.map((f, i) => `<p style="margin-top:6px">· ${esc(f.text)} <span class="muted">第${f.chapter}章</span>
            <button class="btn small ghost fs-resolve" data-t="${esc(f.text)}">回收</button>
            <button class="btn small ghost fs-del" data-t="${esc(f.text)}">删</button></p>`).join('') || '<p class="muted">暂无</p>'}
          ${resolved.length ? `<p class="muted" style="margin-top:8px">已回收 ${resolved.length} 条</p>` : ''}
          <div class="row" style="margin-top:10px">
            <input id="fsNew" placeholder="手动添加伏笔…" style="flex:1">
            <button class="btn small" id="fsAdd">＋</button>
          </div>
        </div>
        <div>
          <b>时间线（近8章）</b>
          ${(s.timeline || []).length > 8 ? '<button class="btn small ghost" id="tlFull">查看完整</button>' : ''}
          ${timeline.map(t => `<p style="margin-top:6px">第${t.chapter}章：<span class="muted">${esc(t.time_place)}</span></p>`).join('') || '<p class="muted">暂无</p>'}
          <b style="display:block;margin-top:10px">专有名词（${r.glossary.length}）</b>
          <p>${r.glossary.slice(0, 60).map(t => `<span class="tag" style="cursor:pointer" title="点击删除" data-term="${esc(t)}">${esc(t)} ×</span>`).join('') || '<span class="muted">暂无</span>'}</p>
          <div class="row" style="margin-top:8px">
            <input id="glNew" placeholder="添加名词（逗号分隔可多个）…" style="flex:1">
            <button class="btn small" id="glAdd">＋</button>
          </div>
        </div>
      </div>`;

    const tlBtn = $('#tlFull');
    if (tlBtn) tlBtn.onclick = () => {
      openModal(`完整时间线（${(s.timeline || []).length} 章）`, (s.timeline || []).map(t => `
        <p style="margin-top:6px"><b>第${t.chapter}章</b>：<span class="muted">${esc(t.time_place)}</span></p>`).join(''));
    };
    $all('.st-char').forEach(el => el.onclick = () => {
      const name = el.dataset.n;
      openModal(`编辑「${esc(name)}」当前状态`, `
        <textarea id="stEdit" rows="3">${esc(s.characters[name] || '')}</textarea>`,
        [{ label: '保存', onClick: async (m, close) => {
          const v = $('#stEdit', m).value.trim();
          if (v) s.characters[name] = v; else delete s.characters[name];
          await save(); close(); toast('已更新', 'ok');
        } }]);
    });
    $all('.fs-resolve').forEach(b => b.onclick = async () => {
      const f = s.foreshadows.find(x => x.text === b.dataset.t && !x.resolved);
      if (f) { f.resolved = true; await save(); toast('已标记回收', 'ok'); }
    });
    $all('.fs-del').forEach(b => b.onclick = async () => {
      s.foreshadows = s.foreshadows.filter(x => !(x.text === b.dataset.t && !x.resolved));
      await save(); toast('已删除', 'ok');
    });
    $('#fsAdd').onclick = async () => {
      const v = $('#fsNew').value.trim();
      if (!v) return;
      (s.foreshadows = s.foreshadows || []).push({ text: v, chapter: s.last_chapter || 0, resolved: false });
      await save(); toast('伏笔已添加', 'ok');
    };
    $all('#stateView .tag[data-term]').forEach(t => t.onclick = async () => {
      r.glossary = r.glossary.filter(x => x !== t.dataset.term);
      await save();
    });
    $('#glAdd').onclick = async () => {
      const parts = $('#glNew').value.split(/[,，、]/).map(x => x.trim()).filter(Boolean);
      if (!parts.length) return;
      r.glossary = r.glossary.concat(parts);
      await save(); toast('名词已添加', 'ok');
    };
  },
};

/* 学习中心（v23）：语料库 → 本地统计 → AI 文风卡 → 用于书籍 */
window.Pages = window.Pages || {};

Pages.corpus = {
  async render(main) {
    main.innerHTML = `
      <h2 class="page-title">📖 学习中心</h2>
      <div class="page-sub">AI 小说自动化的核心：从众多小说中学习。导入参考小说 → 本地统计分析 → AI 提炼「文风卡」→ 注入你的书</div>
      <div class="card">
        <div class="row">
          <button class="btn" id="cpUpload">⬆ 上传小说（TXT/MD）</button>
          <input type="file" id="cpFile" accept=".txt,.md" style="display:none" multiple>
          <button class="btn ghost" id="cpPaste">📋 粘贴文本</button>
          <span class="muted">语料库全局共享（不属于某本书）；支持 GBK/UTF-8，单本 ≤20MB</span>
        </div>
      </div>
      <div id="cpList"></div>`;
    $('#cpUpload').onclick = () => $('#cpFile').click();
    $('#cpFile').onchange = e => this.uploadFiles(e.target.files);
    $('#cpPaste').onclick = () => this.pasteDialog();
    await this.refresh();
  },

  async refresh() {
    let items = [];
    try { items = (await api('/api/corpus')).items; } catch (e) { toast(e.message, 'err'); }
    $('#cpList').innerHTML = items.length ? items.map(x => `
      <div class="card" data-id="${x.id}">
        <div class="row">
          <b style="font-size:15px">${esc(x.title)}</b>
          <span class="muted">${fmtNum(x.words)} 字 · ${esc(x.added)}</span>
          ${x.style_card ? '<span class="tag">已有文风卡</span>' : '<span class="tag plain">未提炼</span>'}
          <span style="flex:1"></span>
          <button class="btn small ghost cp-analyze">📊 本地分析</button>
          <button class="btn small ghost cp-card">${x.style_card ? '查看文风卡' : '✨ AI 提炼文风卡'}</button>
          ${x.style_card ? '<button class="btn small cp-apply">→ 用于当前书</button>' : ''}
          ${x.style_card ? '<button class="btn small ghost cp-imitate">🧪 仿写实验</button>' : ''}
          <button class="btn small ghost cp-compare">🆚 与当前书对比</button>
          <button class="btn small danger cp-del">删</button>
        </div>
        <div class="cp-result" style="display:none;margin-top:10px"></div>
      </div>`).join('')
      : `<div class="empty-state">
          <div class="es-icon">📖</div>
          <div class="es-title">语料库还空着</div>
          <div>把你喜欢的小说丢进来 —— 自己的旧作、同题材爆款、任何值得学的文本<br>AI 会分析它的文风，变成你的写作弹药</div>
          <button class="btn" id="esUpload">⬆ 上传第一本参考小说</button></div>`;
    const esUp = $('#esUpload');
    if (esUp) esUp.onclick = () => $('#cpFile').click();

    $all('#cpList .card[data-id]').forEach(card => {
      const cid = card.dataset.id;
      const box = $('.cp-result', card);
      $('.cp-analyze', card).onclick = async () => {
        box.style.display = '';
        box.innerHTML = '<span class="muted">分析中…</span>';
        try {
          const r = await api(`/api/corpus/${cid}/analyze`);
          box.innerHTML = `
            <div class="grid3">
              <div><b>句子节奏</b><p class="muted" style="margin-top:6px">
                共 ${fmtNum(r.sentences)} 句 · 平均 ${r.avg_sentence} 字/句（中位 ${r.median_sentence}）<br>
                ${Object.entries(r.sentence_dist).map(([k, v]) => `${k} ${v}%`).join('　')}</p></div>
              <div><b>结构比例</b><p class="muted" style="margin-top:6px">
                对话占比 ≈ ${r.dialogue_pct}%<br>平均段落 ${r.para_avg} 字</p></div>
              <div><b>高频词（前15）</b><p class="muted" style="margin-top:6px">
                ${r.top_words.slice(0, 15).map(w => `<span class="tag plain">${esc(w.word)}×${w.count}</span>`).join('')}</p></div>
            </div>`;
        } catch (e) { box.innerHTML = `<span class="badge-err">${esc(e.message)}</span>`; }
      };
      $('.cp-card', card).onclick = async () => {
        const existing = await api(`/api/corpus/${cid}/style-card`);
        if (existing.card) {
          const mask = openModal(`文风卡：${esc(existing.title)}`, `<pre class="code" style="max-height:60vh">${esc(existing.card)}</pre>`,
            [{ label: '🔄 重新提炼', cls: 'ghost', onClick: (m, close) => { close(); this.buildCard(cid, box); } }]);
          $('.modal', mask).classList.add('wide');
        } else {
          this.buildCard(cid, box);
        }
      };
      const applyBtn = $('.cp-apply', card);
      if (applyBtn) applyBtn.onclick = async () => {
        if (!App.requireBook()) return;
        try {
          await api(`/api/corpus/${cid}/to-book`, { method: 'POST', body: { book_id: App.currentBook, with_excerpt: true } });
          toast(`文风卡+样本已存入《${App.book()?.name}》参考范文库，写作时自动注入`, 'ok', 6000);
        } catch (e) { toast(e.message, 'err'); }
      };
      const imitateBtn = $('.cp-imitate', card);
      if (imitateBtn) imitateBtn.onclick = () => this.imitateDialog(cid);
      $('.cp-compare', card).onclick = async () => {
        if (!App.requireBook()) return;
        box.style.display = '';
        box.innerHTML = '<span class="muted">对比分析中…</span>';
        try {
          const r = await api(`/api/corpus/${cid}/compare?book_id=${encodeURIComponent(App.currentBook)}`);
          const row = (label, mine, ref) => `<tr><td>${label}</td><td>${mine}</td><td>${ref}</td></tr>`;
          const distStr = d => Object.entries(d).map(([k, v]) => `${k.split('(')[0]}${v}%`).join(' ');
          box.innerHTML = `
            <table class="tbl"><tr><th>指标</th><th>《${esc(App.book()?.name)}》(我的)</th><th>《${esc(r.corpus_title)}》(参考)</th></tr>
            ${row('平均句长', r.book.avg_sentence + ' 字', r.corpus.avg_sentence + ' 字')}
            ${row('句长分布', distStr(r.book.sentence_dist), distStr(r.corpus.sentence_dist))}
            ${row('对话占比', r.book.dialogue_pct + '%', r.corpus.dialogue_pct + '%')}
            ${row('平均段落', r.book.para_avg + ' 字', r.corpus.para_avg + ' 字')}
            </table>
            <p class="muted" style="margin-top:6px">差距大的指标就是文风差异所在——想靠近参考风格，把对应指标写进细纲卡或模板里约束 AI。</p>`;
        } catch (e) { box.innerHTML = `<span class="badge-err">${esc(e.message)}</span>`; }
      };
      $('.cp-del', card).onclick = async () => {
        if (!confirm('删除这部语料？（文风卡一并删除）')) return;
        await api(`/api/corpus/${cid}`, { method: 'DELETE' });
        this.refresh();
      };
    });
  },

  async buildCard(cid, box) {
    box.style.display = '';
    box.innerHTML = '<span class="muted">✨ AI 精读中（本地统计 + 三段采样，约需十几秒）…</span>';
    try {
      const r = await api(`/api/corpus/${cid}/style-card`, { method: 'POST' });
      box.innerHTML = '';
      toast('文风卡已生成', 'ok');
      this.refresh();
      const mask = openModal('文风卡已生成', `<pre class="code" style="max-height:60vh">${esc(r.card)}</pre>`);
      $('.modal', mask).classList.add('wide');
    } catch (e) {
      box.innerHTML = `<span class="badge-err">${esc(e.message)}</span>`;
    }
  },

  imitateDialog(cid) {
    let abort = null;
    const mask = openModal('🧪 仿写实验室', `
      <p class="muted">用这部语料的文风写一段样章（只学文风，不抄情节）。满意的话可复制进正文或存参考。</p>
      <label class="f">情节梗概 *</label>
      <textarea id="imPlot" rows="3" placeholder="例如：深夜雨中，主角在旧书店发现一本记载自己命运的书"></textarea>
      <label class="f">目标字数</label>
      <select id="imWords"><option>600</option><option selected>1000</option><option>1500</option></select>
      <div class="row" style="margin-top:10px">
        <button class="btn" id="imGo">开始仿写</button>
        <button class="btn ghost small" id="imCopy" style="display:none">📋 复制结果</button>
      </div>
      <div id="imOut" class="gen-output" style="display:none"></div>`);
    $('.modal', mask).classList.add('wide');
    let buf = '';
    $('#imGo', mask).onclick = () => {
      const plot = $('#imPlot', mask).value.trim();
      if (!plot) return toast('先写情节梗概', 'warn');
      if (abort) return;
      const out = $('#imOut', mask);
      out.style.display = '';
      out.textContent = '';
      buf = '';
      $('#imGo', mask).disabled = true;
      abort = apiStream('/api/generate', {
        mode: 'imitate', book_id: App.currentBook || null,
        params: { cid, plot, target_words: Number($('#imWords', mask).value) },
      }, {
        onDelta: t => { buf += t; out.textContent = buf; out.scrollTop = out.scrollHeight; },
        onDone: () => {
          abort = null;
          $('#imGo', mask).disabled = false;
          $('#imCopy', mask).style.display = '';
        },
        onError: m => { abort = null; $('#imGo', mask).disabled = false; toast(m, 'err', 7000); },
      });
    };
    $('#imCopy', mask).onclick = () => copyText(buf);
  },

  async uploadFiles(files) {
    for (const f of files) {
      const fd = new FormData();
      fd.append('file', f);
      try {
        const r = await api('/api/corpus/upload', { method: 'POST', body: fd });
        toast(`已入库：${r.title}（${fmtNum(r.words)} 字）`, 'ok');
      } catch (e) { toast(`${f.name}：${e.message}`, 'err'); }
    }
    this.refresh();
  },

  pasteDialog() {
    openModal('粘贴参考文本', `
      <label class="f">标题</label>
      <input id="cpTitle" placeholder="例如：某爆款第一卷">
      <label class="f">正文（≥500字）</label>
      <textarea id="cpText" rows="12"></textarea>`,
      [{ label: '入库', onClick: async (m, close) => {
        try {
          const r = await api('/api/corpus/paste', { method: 'POST', body: {
            title: $('#cpTitle', m).value.trim(), text: $('#cpText', m).value } });
          close();
          toast(`已入库：${r.title}`, 'ok');
          this.refresh();
        } catch (e) { toast(e.message, 'err'); }
      } }]);
  },
};

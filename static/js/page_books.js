/* 书架：书籍管理 */
window.Pages = window.Pages || {};

Pages.books = {
  async render(main) {
    main.innerHTML = `
      <h2 class="page-title">📚 书架</h2>
      <div class="page-sub">每本书独立文件夹保存于 data/books/，点击卡片切换当前书籍</div>
      <div class="shelf-bar">
        <button class="btn" id="btnNewBook">＋ 新建书籍</button>
        <span style="width:10px"></span>
        ${['全部', '连载中', '草稿', '完结'].map(s =>
          `<button class="chip ${(this.filter || '全部') === s ? 'active' : ''}" data-f="${s}">${s}</button>`).join('')}
        <select id="shelfSort" style="margin-left:auto">
          <option value="updated" ${this.sort === 'updated' || !this.sort ? 'selected' : ''}>按更新时间</option>
          <option value="words" ${this.sort === 'words' ? 'selected' : ''}>按总字数</option>
          <option value="chapters" ${this.sort === 'chapters' ? 'selected' : ''}>按章节数</option>
          <option value="name" ${this.sort === 'name' ? 'selected' : ''}>按书名</option>
        </select>
      </div>
      <div id="guideCard"></div>
      <div class="book-grid" id="bookGrid"></div>`;
    $('#btnNewBook').onclick = () => this.editDialog(null);
    $all('.shelf-bar .chip').forEach(c => c.onclick = () => {
      this.filter = c.dataset.f;
      this.render(main);
    });
    $('#shelfSort').onchange = e => {
      this.sort = e.target.value;
      this.renderGrid();
    };
    await App.loadBooks();
    this.renderGrid();
    this.renderGuide();
  },

  visibleBooks() {
    let books = [...App.books];
    if (this.filter && this.filter !== '全部') {
      books = books.filter(b => b.status === this.filter);
    }
    const sort = this.sort || 'updated';
    books.sort((a, b) => {
      if (sort === 'name') return a.name.localeCompare(b.name, 'zh');
      if (sort === 'words') return b.words - a.words;
      if (sort === 'chapters') return b.chapters - a.chapters;
      return (b.updated || '').localeCompare(a.updated || '');
    });
    return books;
  },

  async renderGuide() {
    let cfg = null;
    try { cfg = (await api('/api/config')).config; } catch (_) { return; }
    if (!$('#guideCard')) return;   // R4：await 期间页面可能已切走
    const hasProfile = (cfg.api_profiles || []).length > 0;
    const hasRole = !!(cfg.roles?.writing?.chain?.length || cfg.roles?.writing?.primary);
    const hasBook = App.books.length > 0;
    const book = App.book();
    const hasChapter = !!book && book.chapters > 0;
    if (hasProfile && hasRole && hasBook && hasChapter) {
      $('#guideCard').innerHTML = '';
      return;  // 全部就绪，不再显示引导
    }
    const step = (done, num, text, page) => `
      <div class="guide-step ${done ? 'done' : ''}">
        <div class="gs-icon">${done ? '✓' : num}</div>
        <span>${text}</span>
        ${done ? '' : `<span class="gs-link" data-page="${page}">去完成 →</span>`}
      </div>`;
    $('#guideCard').innerHTML = `
      <div class="card">
        <h3>🚀 快速上手（完成后本卡片自动消失）</h3>
        <div class="guide-steps">
          ${step(hasProfile, 1, '添加 API 档案（URL + Key + 模型名）', 'config')}
          ${step(hasRole, 2, '在「角色分工」把档案设为「正文写作」', 'config')}
          ${step(hasBook, 3, '新建一本书', 'books')}
          ${step(hasChapter, 4, '上传素材（可选）后，到写作台生成或写下第一章', 'writer')}
        </div>
        <p class="muted" style="margin-top:10px">进阶：素材库上传人设大纲 → 资料理解页重建 RAG 索引 / 走 NotebookLM 桥接 → 批量任务连写多章</p>
      </div>`;
    $all('#guideCard .gs-link').forEach(el => el.onclick = () => showPage(el.dataset.page));
  },

  renderGrid() {
    const grid = $('#bookGrid');
    if (!App.books.length) {
      grid.innerHTML = `<div class="empty-state" style="grid-column:1/-1">
        <div class="es-icon">📚</div>
        <div class="es-title">书架还空着</div>
        <div>创建第一本书，开始你的故事</div>
        <button class="btn" id="esNewBook">＋ 新建书籍</button></div>`;
      $('#esNewBook').onclick = () => this.editDialog(null);
      return;
    }
    const shown = this.visibleBooks();
    if (!shown.length) {
      grid.innerHTML = '<div class="muted">当前筛选下没有书籍</div>';
      return;
    }
    // 三批R2：按书名散列自动配色的封面块
    const coverStyle = name => {
      let h = 0;
      for (const ch of name) h = (h * 31 + ch.codePointAt(0)) % 360;
      return `background:linear-gradient(135deg, hsl(${h},46%,38%), hsl(${(h + 40) % 360},52%,26%))`;
    };
    grid.innerHTML = shown.map(b => `
      <div class="book-card ${b.id === App.currentBook ? 'current' : ''}" data-id="${esc(b.id)}">
        <div class="book-cover" style="${coverStyle(b.name)}">${esc([...b.name][0] || '书')}</div>
        <div class="bname">${esc(b.name)}</div>
        <div>${(b.tags || []).map(t => `<span class="tag">${esc(t)}</span>`).join('')}
             <span class="tag" style="color:var(--ok)">${esc(b.status)}</span></div>
        <div class="bstats">${b.chapters} 章 · ${fmtNum(b.words)} 字 · 更新 ${esc(b.updated || '—')}</div>
        ${b.target_words ? (() => {
          const pct = Math.min(100, Math.round(b.words / b.target_words * 100));
          return `<div class="bar" style="margin:6px 0"><div style="width:${pct}%"></div></div>
            <div class="muted">目标 ${fmtNum(b.target_words)} 字 · 已完成 ${pct}%</div>`;
        })() : ''}
        <div class="muted" style="margin-bottom:10px">${esc((b.intro || '').slice(0, 60))}</div>
        <div class="row">
          <button class="btn small ghost act-edit">编辑</button>
          <button class="btn small ghost act-export-txt">导出TXT</button>
          <button class="btn small ghost act-export-md">导出MD</button>
          <button class="btn small ghost act-export-epub">📱 EPUB</button>
          <button class="btn small ghost act-sens">🚫 敏感词</button>
          <button class="btn small danger act-del">删除</button>
        </div>
      </div>`).join('');

    $all('.book-card', grid).forEach(card => {
      const id = card.dataset.id;
      card.onclick = e => {
        if (e.target.closest('button')) return;
        App.setBook(id);
        this.renderGrid();
      };
      $('.act-edit', card).onclick = () => this.editDialog(App.books.find(b => b.id === id));
      $('.act-export-txt', card).onclick = () => this.exportDialog(id, 'txt');
      $('.act-export-md', card).onclick = () => this.exportDialog(id, 'md');
      $('.act-export-epub', card).onclick = () => this.exportDialog(id, 'epub');
      $('.act-sens', card).onclick = () => this.sensitiveScan(id);
      $('.act-del', card).onclick = () => this.deleteDialog(id);
    });
  },

  exportDialog(id, fmt) {
    const book = App.books.find(b => b.id === id);
    openModal(`导出《${esc(id)}》为 ${fmt.toUpperCase()}`, `
      <p class="muted">共 ${book?.chapters || '?'} 章。留空导出整书，或填章节范围（如 1-50 分卷投稿）。</p>
      <div class="row" style="margin-top:8px">
        <input id="expStart" type="number" min="1" placeholder="起始章（可空）" style="flex:1">
        <span>—</span>
        <input id="expEnd" type="number" min="1" placeholder="结束章（可空）" style="flex:1">
      </div>`,
      [{ label: '导出', onClick: (mask, close) => {
        const s = Number($('#expStart', mask).value) || 0;
        const e = Number($('#expEnd', mask).value) || 0;
        if (s && e && s > e) return toast('起始章不能大于结束章', 'warn');
        const url = fmt === 'epub'
          ? `/api/books/${encodeURIComponent(id)}/export-epub?start=${s}&end=${e}`
          : `/api/books/${encodeURIComponent(id)}/export?fmt=${fmt}&start=${s}&end=${e}`;
        window.open(url);
        close();
      } }]);
  },

  async sensitiveScan(id) {
    toast('全书敏感词扫描中…');
    try {
      const r = await api(`/api/books/${encodeURIComponent(id)}/sensitive-scan`);
      if (!r.words_configured) {
        return openModal('敏感词扫描', '<p class="muted">词表为空 —— 先到「配置中心 → 敏感词表」添加需要检查的词（一行一个）。</p>');
      }
      if (!r.hits.length) {
        return openModal('✅ 敏感词扫描', `<p>词表共 ${r.words_configured} 个词，全书未命中。</p>`);
      }
      openModal(`⚠️ 敏感词扫描：命中 ${r.hits.length} 处`, `
        <table class="tbl"><tr><th>章节</th><th>敏感词</th><th>次数</th></tr>
        ${r.hits.map(h => `<tr><td>第${h.num}章 ${esc((h.title || '').replace(/^第\d+章\s*/, ''))}</td>
          <td class="badge-err">${esc(h.word)}</td><td>${h.count}</td></tr>`).join('')}</table>
        <p class="muted" style="margin-top:8px">到写作台打开对应章节，用「敏感词」按钮一键替换，或「查找替换」手工改写。</p>`);
    } catch (e) { toast(e.message, 'err'); }
  },

  editDialog(book) {
    const isNew = !book;
    openModal(isNew ? '新建书籍' : '编辑书籍', `
      <label class="f">书名 *</label>
      <input id="bkName" value="${esc(book?.name || '')}" placeholder="例如：星海拾荒者">
      <label class="f">状态</label>
      <select id="bkStatus">
        ${['草稿', '连载中', '完结'].map(s => `<option ${book?.status === s ? 'selected' : ''}>${s}</option>`).join('')}
      </select>
      <label class="f">文风/题材标签（逗号分隔）</label>
      <input id="bkTags" value="${esc((book?.tags || []).join('，'))}" placeholder="例如：赛博朋克，都市，快节奏">
      <label class="f">目标总字数（0=不设目标，书架卡片显示进度条）</label>
      <input id="bkTarget" type="number" step="10000" value="${book?.target_words || 0}">
      <label class="f">简介 / 核心构思</label>
      <textarea id="bkIntro" rows="4" placeholder="一句话故事、核心冲突、主角目标……">${esc(book?.intro || '')}</textarea>`,
      [{ label: isNew ? '创建' : '保存', onClick: async (mask, close) => {
        const body = {
          name: $('#bkName', mask).value.trim(),
          status: $('#bkStatus', mask).value,
          tags: $('#bkTags', mask).value.split(/[,，、]/).map(s => s.trim()).filter(Boolean),
          intro: $('#bkIntro', mask).value.trim(),
          target_words: Number($('#bkTarget', mask).value) || 0,
        };
        if (!body.name) return toast('书名不能为空', 'warn');
        try {
          if (isNew) {
            const r = await api('/api/books', { method: 'POST', body });
            App.setBook(r.id);
          } else {
            const r = await api(`/api/books/${encodeURIComponent(book.id)}`, { method: 'PUT', body });
            if (App.currentBook === book.id) App.currentBook = r.id;
          }
          close();
          await App.loadBooks();
          this.renderGrid();
          toast(isNew ? '书籍已创建' : '已保存', 'ok');
        } catch (e) { toast(e.message, 'err'); }
      } }]);
  },

  deleteDialog(id) {
    openModal('删除书籍', `
      <p>删除《${esc(id)}》？<br><span class="muted">不会真正销毁：整个文件夹会移入 data/books/_回收站/，可手动找回。</span></p>
      <label class="f">输入书名确认删除</label>
      <input id="delConfirm" placeholder="${esc(id)}">`,
      [{ label: '删除', cls: 'danger', onClick: async (mask, close) => {
        const v = $('#delConfirm', mask).value.trim();
        if (v !== id) return toast('输入的书名不一致', 'warn');
        try {
          await api(`/api/books/${encodeURIComponent(id)}?confirm=${encodeURIComponent(id)}`, { method: 'DELETE' });
          close();
          if (App.currentBook === id) App.currentBook = '';
          await App.loadBooks();
          this.renderGrid();
          toast('已移入回收站', 'ok');
        } catch (e) { toast(e.message, 'err'); }
      } }]);
  },
};

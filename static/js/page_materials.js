/* 素材库：世界观 / 人物 / 大纲 / 参考范文，支持上传 TXT/MD */
window.Pages = window.Pages || {};

Pages.materials = {
  state: { category: 'worldview', items: [], current: null },
  CATS: [
    ['worldview', '🌍 世界观设定'],
    ['characters', '👤 人物库'],
    ['outlines', '📖 剧情大纲'],
    ['references', '📄 参考范文'],
  ],

  async render(main) {
    if (!App.requireBook()) return;
    main.innerHTML = `
      <h2 class="page-title">🗂 素材库 <span class="muted">《${esc(App.book()?.name || '')}》</span></h2>
      <div class="page-sub">素材以 .md 文件保存在书籍文件夹内；写作时按需自动注入上下文，并供 RAG 检索</div>
      <div class="mat-tabs" id="matTabs">
        ${this.CATS.map(([k, n]) => `<button data-cat="${k}" class="${k === this.state.category ? 'active' : ''}">${n}</button>`).join('')}
      </div>
      <div class="mat-layout">
        <div class="card" id="matListCard">
          <div class="row" style="margin-bottom:10px">
            <button class="btn small" id="btnNewMat">＋ 新建</button>
            <button class="btn ghost small" id="btnUpload">⬆ 上传文件</button>
            <input type="file" id="fileInput" accept=".txt,.md" style="display:none" multiple>
          </div>
          <div id="matList"></div>
        </div>
        <div class="card" id="matEditor"></div>
      </div>`;

    $all('#matTabs button').forEach(b => b.onclick = () => {
      this.state.category = b.dataset.cat;
      this.state.current = null;
      this.render(main);
    });
    $('#btnNewMat').onclick = () => { this.state.current = { title: '', text: '', tags: [], file: null }; this.renderEditor(); };
    $('#btnUpload').onclick = () => $('#fileInput').click();
    $('#fileInput').onchange = e => this.uploadFiles(e.target.files);

    await this.loadItems();
    this.renderEditor();
  },

  async loadItems() {
    try {
      const r = await api(`/api/books/${encodeURIComponent(App.currentBook)}/materials/${this.state.category}`);
      this.state.items = r.items;
    } catch (e) { this.state.items = []; toast(e.message, 'err'); }
    const list = $('#matList');
    list.innerHTML = this.state.items.length
      ? this.state.items.map(m => `
        <div class="mat-item ${this.state.current?.file === m.file ? 'active' : ''}" data-file="${esc(m.file)}">
          <div class="mt">${esc(m.title)}</div>
          <div class="muted">${fmtNum(m.words)} 字 ${m.tags.map(t => `<span class="tag">${esc(t)}</span>`).join('')}</div>
        </div>`).join('')
      : '<div class="muted">暂无素材，点击「新建」或「上传文件」</div>';
    $all('.mat-item', list).forEach(el => el.onclick = () => {
      this.state.current = this.state.items.find(m => m.file === el.dataset.file);
      this.loadItems();
      this.renderEditor();
    });
  },

  renderEditor() {
    const ed = $('#matEditor');
    const cur = this.state.current;
    if (!cur) {
      ed.innerHTML = `<div class="muted">← 选择左侧素材查看编辑，或新建/上传<br><br>
        <b>各分类用途：</b><br>
        🌍 世界观设定：力量体系、地图、势力、规则 —— 写作时自动注入<br>
        👤 人物库：<b>每个人物建一条</b>，标题=人物名，正文写人设与行为禁忌 —— 出场人物优先注入<br>
        📖 剧情大纲：总纲（标题含"总纲"二字）、分卷细纲（内含"第N章"可被自动定位）<br>
        📄 参考范文：文风模仿样本，只学文风不抄情节</div>`;
      return;
    }
    ed.innerHTML = `
      <label class="f">标题${this.state.category === 'characters' ? '（人物名）' : ''} *</label>
      <input id="matTitle" value="${esc(cur.title)}">
      <label class="f">标签（逗号分隔，可空）</label>
      <input id="matTags" value="${esc((cur.tags || []).join('，'))}">
      <label class="f">内容 *</label>
      <textarea id="matText" rows="18">${esc(cur.text)}</textarea>
      <div class="row" style="margin-top:10px">
        <button class="btn" id="btnSaveMat">💾 保存</button>
        ${cur.file ? '<button class="btn danger small" id="btnDelMat">删除</button>' : ''}
        <span class="muted" id="matWords">${(cur.text || '').length} 字</span>
      </div>`;
    $('#matText').addEventListener('input', () => {
      $('#matWords').textContent = $('#matText').value.length + ' 字';
    });
    $('#btnSaveMat').onclick = async () => {
      const title = $('#matTitle').value.trim();
      const text = $('#matText').value;
      if (!title || !text.trim()) return toast('标题与内容不能为空', 'warn');
      try {
        const r = await api(`/api/books/${encodeURIComponent(App.currentBook)}/materials/${this.state.category}`, {
          method: 'POST',
          body: {
            title, text,
            tags: $('#matTags').value.split(/[,，、]/).map(s => s.trim()).filter(Boolean),
            old_file: cur.file,
          },
        });
        this.state.current = { ...cur, file: r.file, title, text };
        toast('已保存（记得在「资料理解」页重建 RAG 索引）', 'ok');
        await this.loadItems();
      } catch (e) { toast(e.message, 'err'); }
    };
    const del = $('#btnDelMat');
    if (del) del.onclick = async () => {
      if (!confirm(`删除素材「${cur.title}」？`)) return;
      try {
        await api(`/api/books/${encodeURIComponent(App.currentBook)}/materials/${this.state.category}/${encodeURIComponent(cur.file)}`, { method: 'DELETE' });
        this.state.current = null;
        toast('已删除', 'ok');
        await this.loadItems();
        this.renderEditor();
      } catch (e) { toast(e.message, 'err'); }
    };
  },

  async uploadFiles(files) {
    for (const f of files) {
      const fd = new FormData();
      fd.append('file', f);
      try {
        const r = await api(`/api/books/${encodeURIComponent(App.currentBook)}/materials/${this.state.category}/upload`, {
          method: 'POST', body: fd,
        });
        toast(`已导入：${r.title}（${fmtNum(r.words)} 字）`, 'ok');
      } catch (e) { toast(`${f.name} 导入失败：${e.message}`, 'err'); }
    }
    await this.loadItems();
  },
};

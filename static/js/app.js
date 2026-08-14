/* 应用外壳：导航、全局书籍选择、页面路由 */
window.Pages = window.Pages || {};

window.App = {
  books: [],
  templates: [],
  currentBook: localStorage.getItem('currentBook') || '',

  async loadBooks() {
    try {
      const data = await api('/api/books');
      this.books = data.books;
      if (this.currentBook && !this.books.find(b => b.id === this.currentBook)) {
        this.currentBook = '';
      }
      if (!this.currentBook && this.books.length) this.currentBook = this.books[0].id;
      this.renderBookPicker();
    } catch (e) { toast('加载书籍失败：' + e.message, 'err'); }
  },

  async loadTemplates() {
    try { this.templates = (await api('/api/templates')).templates; }
    catch (e) { this.templates = []; }
  },

  setBook(id) {
    this.currentBook = id;
    localStorage.setItem('currentBook', id);
    this.renderBookPicker();
    // 刷新当前页面
    const active = $('#nav button.active');
    if (active) showPage(active.dataset.page);
  },

  renderBookPicker() {
    const sel = $('#globalBook');
    sel.innerHTML = this.books.length
      ? this.books.map(b => `<option value="${esc(b.id)}" ${b.id === this.currentBook ? 'selected' : ''}>${esc(b.name)}</option>`).join('')
      : '<option value="">（尚无书籍）</option>';
  },

  book() { return this.books.find(b => b.id === this.currentBook) || null; },

  requireBook() {
    if (!this.currentBook) {
      toast('请先在「书架」创建并选择一本书', 'warn');
      showPage('books');
      return false;
    }
    return true;
  },
};

/* ---------- 主题系统 ---------- */
const Theme = {
  ACCENTS: { indigo: '#6c8cff', jade: '#3ec9a7', amber: '#e8b04b', rose: '#ef7f96', violet: '#a97fe8' },

  init() {
    this.apply(localStorage.getItem('theme') || 'dark',
               localStorage.getItem('accent') || 'indigo');
    $('#btnThemeMode').onclick = () => {
      const next = (localStorage.getItem('theme') || 'dark') === 'dark' ? 'light' : 'dark';
      this.apply(next, localStorage.getItem('accent') || 'indigo');
    };
  },

  apply(mode, accent) {
    document.documentElement.setAttribute('data-theme', mode);
    document.documentElement.setAttribute('data-accent', accent);
    localStorage.setItem('theme', mode);
    localStorage.setItem('accent', accent);
    $('#btnThemeMode').textContent = mode === 'dark' ? '🌙 深色' : '☀️ 浅色';
    const dots = $('#accentDots');
    dots.innerHTML = Object.entries(this.ACCENTS).map(([k, c]) =>
      `<div class="accent-dot ${k === accent ? 'active' : ''}" data-a="${k}" style="background:${c}" title="${k}"></div>`).join('');
    $all('.accent-dot', dots).forEach(d => d.onclick = () => this.apply(mode, d.dataset.a));
  },
};

function showPage(name) {
  // 迭代一：配置页有未保存改动时提示（不拦截，避免卡死操作流）
  if (Pages.config?.dirty && $('#nav button.active')?.dataset.page === 'config' && name !== 'config') {
    toast('⚠ 配置有未保存的改动（返回配置中心点「保存全部配置」）', 'warn', 5000);
    Pages.config.dirty = false;
  }
  $('#app').classList.remove('focus');
  $('#focusExit')?.remove();
  // R4：离开页面立即清理残留定时器（此前靠下一次 tick 自检，最长残留 4-8 秒）
  if (Pages.queue?.timer) { clearInterval(Pages.queue.timer); Pages.queue.timer = null; }
  if (Pages.writer?.state?.draftTimer) { clearInterval(Pages.writer.state.draftTimer); Pages.writer.state.draftTimer = null; }
  $all('#nav button').forEach(b => b.classList.toggle('active', b.dataset.page === name));
  const main = $('#main');
  main.innerHTML = '';
  // 三批R2：页面进入过渡动画
  main.classList.remove('page-enter');
  void main.offsetWidth;
  main.classList.add('page-enter');
  const page = Pages[name];
  if (page) page.render(main);
}

/* ---------- v3：全书搜索 ---------- */
async function globalSearch() {
  if (!App.requireBook()) return;
  const mask = openModal(`🔍 全书搜索 · 《${esc(App.book()?.name || '')}》`, `
    <div class="row"><input id="gsQuery" placeholder="搜索素材与章节正文（至少2个字）" style="flex:1" autofocus>
    <button class="btn" id="gsGo">搜索</button></div>
    <div id="gsResults" style="margin-top:12px"></div>`);
  const run = async () => {
    const q = $('#gsQuery', mask).value.trim();
    if (q.length < 2) return toast('关键词至少 2 个字', 'warn');
    const box = $('#gsResults', mask);
    box.innerHTML = '<p class="muted">搜索中…</p>';
    try {
      const r = await api(`/api/books/${encodeURIComponent(App.currentBook)}/search?q=${encodeURIComponent(q)}`);
      const hl = s => esc(s).split(esc(q)).join(`<mark>${esc(q)}</mark>`);
      box.innerHTML = r.hits.length ? r.hits.map(h => h.kind === 'chapter'
        ? `<div class="search-hit" data-kind="chapter" data-num="${h.num}">
             <b>📄 ${esc(h.title)}</b> <span class="tag plain">${h.count} 处</span><br>
             <span class="muted">${hl(h.snippet)}</span></div>`
        : `<div class="search-hit" data-kind="material" data-cat="${esc(h.category)}">
             <b>🗂 [${esc(h.cat_name)}] ${esc(h.title)}</b> <span class="tag plain">${h.count} 处</span><br>
             <span class="muted">${hl(h.snippet)}</span></div>`).join('')
        : '<p class="muted">无命中</p>';
      $all('.search-hit', box).forEach(el => el.onclick = () => {
        mask.remove();
        if (el.dataset.kind === 'chapter') {
          showPage('writer');
          setTimeout(() => Pages.writer.openChapter(Number(el.dataset.num)), 400);
        } else {
          Pages.materials.state.category = el.dataset.cat;
          showPage('materials');
        }
      });
    } catch (e) { box.innerHTML = `<p class="badge-err">${esc(e.message)}</p>`; }
  };
  $('#gsGo', mask).onclick = run;
  $('#gsQuery', mask).addEventListener('keydown', e => { if (e.key === 'Enter') run(); });
  setTimeout(() => $('#gsQuery', mask).focus(), 100);
}

/* ---------- v6：命令面板（Ctrl+K） ---------- */
const Palette = {
  open() {
    if ($('.palette-mask')) return;
    const cmds = [
      { icon: '📚', label: '书架', hint: '页面', run: () => showPage('books') },
      { icon: '✍️', label: '写作台', hint: '页面', run: () => showPage('writer') },
      { icon: '🗂', label: '素材库', hint: '页面', run: () => showPage('materials') },
      { icon: '🧠', label: '资料理解', hint: '页面', run: () => showPage('knowledge') },
      { icon: '⏳', label: '批量任务', hint: '页面', run: () => showPage('queue') },
      { icon: '🧩', label: '模板库', hint: '页面', run: () => showPage('templates') },
      { icon: '📊', label: '统计', hint: '页面', run: () => showPage('stats') },
      { icon: '⚙️', label: '配置中心', hint: '页面', run: () => showPage('config') },
      { icon: '❓', label: '使用手册', hint: '页面', run: () => showPage('help') },
      { icon: '🔍', label: '全书搜索', hint: '工具', run: () => globalSearch() },
      { icon: '➕', label: '新建书籍', hint: '操作', run: () => { showPage('books'); setTimeout(() => Pages.books.editDialog(null), 300); } },
      ...App.books.map(b => ({ icon: '📖', label: `切换到《${b.name}》`, hint: '书籍',
        run: () => { App.setBook(b.id); toast(`当前书籍：${b.name}`, 'ok'); } })),
    ];
    const mask = document.createElement('div');
    mask.className = 'palette-mask';
    mask.innerHTML = `<div class="palette">
      <input id="palInput" placeholder="输入命令或书名…（↑↓ 选择，Enter 执行，Esc 关闭）">
      <div class="palette-list" id="palList"></div></div>`;
    document.body.appendChild(mask);
    const input = $('#palInput', mask);
    let filtered = cmds, sel = 0;
    const renderList = () => {
      $('#palList', mask).innerHTML = filtered.map((c, i) => `
        <div class="palette-item ${i === sel ? 'sel' : ''}" data-i="${i}">
          <span>${c.icon}</span><span>${esc(c.label)}</span><span class="pi-hint">${c.hint}</span>
        </div>`).join('') || '<div class="palette-item muted">无匹配</div>';
      $all('.palette-item[data-i]', mask).forEach(el =>
        el.onclick = () => { const c = filtered[Number(el.dataset.i)]; mask.remove(); c.run(); });
    };
    input.oninput = () => {
      const q = input.value.trim().toLowerCase();
      filtered = q ? cmds.filter(c => c.label.toLowerCase().includes(q)) : cmds;
      sel = 0;
      renderList();
    };
    input.onkeydown = e => {
      if (e.key === 'Escape') mask.remove();
      else if (e.key === 'ArrowDown') { sel = Math.min(sel + 1, filtered.length - 1); renderList(); }
      else if (e.key === 'ArrowUp') { sel = Math.max(sel - 1, 0); renderList(); }
      else if (e.key === 'Enter' && filtered[sel]) { const c = filtered[sel]; mask.remove(); c.run(); }
    };
    mask.addEventListener('mousedown', e => { if (e.target === mask) mask.remove(); });
    renderList();
    setTimeout(() => input.focus(), 50);
  },
};

/* ---------- v16：侧栏折叠 ---------- */
const NavMini = {
  init() {
    // logo 文本也拆开，折叠时只留图标
    const logo = $('#sidebar .logo');
    const logoText = logo.childNodes[0];
    if (logoText && logoText.nodeType === 3) {
      const raw = logoText.textContent.trim();
      const span = document.createElement('span');
      span.className = 'txt';
      span.textContent = ' ' + raw.slice(2).trim();
      logoText.textContent = raw.slice(0, 2);
      logo.insertBefore(span, logoText.nextSibling);
    }
    // 把每个导航按钮拆成 emoji + 文本，折叠时只留 emoji
    $all('#nav button[data-page]').forEach(b => {
      const raw = b.textContent.trim();
      const sp = raw.indexOf(' ');
      if (sp > 0) b.innerHTML = `${esc(raw.slice(0, sp))}<span class="nav-txt"> ${esc(raw.slice(sp + 1))}</span>`;
    });
    const apply = mini => {
      $('#app').classList.toggle('nav-mini', mini);
      $('#navToggle').textContent = mini ? '⇥' : '⇤ 折叠';
      localStorage.setItem('navMini', mini ? '1' : '');
    };
    $('#navToggle').onclick = () => apply(!$('#app').classList.contains('nav-mini'));
    apply(localStorage.getItem('navMini') === '1');
  },
};

/* ---------- v19：灵感收集箱（任何页面可用） ---------- */
async function openInbox() {
  if (!App.requireBook()) return;
  const bid = encodeURIComponent(App.currentBook);
  const mask = openModal(`📥 灵感收集箱 · 《${esc(App.book()?.name || '')}》`, `
    <div class="row">
      <textarea id="ibText" rows="2" placeholder="闪过的点子、金句、桥段……随手丢进来（Ctrl+Enter 保存）" style="flex:1"></textarea>
      <button class="btn" id="ibAdd" style="align-self:flex-end">存入</button>
    </div>
    <div id="ibList" style="margin-top:12px;max-height:50vh;overflow-y:auto"></div>`);
  const refresh = async () => {
    const r = await api(`/api/books/${bid}/inbox`);
    $('#ibList', mask).innerHTML = r.notes.length ? r.notes.map(n => `
      <div class="card" style="margin-bottom:8px;padding:10px 12px">
        <div style="white-space:pre-wrap;margin-bottom:6px">${esc(n.text)}</div>
        <div class="row">
          <span class="muted">${esc(n.created)}</span>
          <span style="flex:1"></span>
          <button class="btn small ghost ib-mat" data-id="${n.id}">→ 素材库</button>
          <button class="btn small ghost ib-fs" data-id="${n.id}">→ 伏笔</button>
          <button class="btn small ghost ib-del" data-id="${n.id}">删</button>
        </div>
      </div>`).join('') : '<p class="muted">空空如也 —— 灵感来了就丢进来，转素材/伏笔前不会丢</p>';
    $all('.ib-del', mask).forEach(b => b.onclick = async () => {
      await api(`/api/books/${bid}/inbox/${b.dataset.id}`, { method: 'DELETE' });
      refresh();
    });
    $all('.ib-fs', mask).forEach(b => b.onclick = async () => {
      await api(`/api/books/${bid}/inbox/${b.dataset.id}/to-foreshadow`, { method: 'POST', body: {} });
      toast('已转为伏笔（资料理解页可查看）', 'ok');
      refresh();
    });
    $all('.ib-mat', mask).forEach(b => b.onclick = () => {
      const cats = [['worldview', '世界观'], ['characters', '人物'], ['outlines', '大纲'], ['references', '参考']];
      openModal('转入素材库', `
        <label class="f">分类</label>
        <select id="ibCat">${cats.map(([k, n]) => `<option value="${k}">${n}</option>`).join('')}</select>
        <label class="f">标题（可空自动生成）</label>
        <input id="ibTitle">`,
        [{ label: '转入', onClick: async (m2, close2) => {
          const r2 = await api(`/api/books/${bid}/inbox/${b.dataset.id}/to-material`, {
            method: 'POST', body: { category: $('#ibCat', m2).value, title: $('#ibTitle', m2).value } });
          close2();
          toast(`已转入素材库：${r2.title}`, 'ok');
          refresh();
        } }]);
    });
  };
  const add = async () => {
    const text = $('#ibText', mask).value.trim();
    if (!text) return;
    await api(`/api/books/${bid}/inbox`, { method: 'POST', body: { text } });
    $('#ibText', mask).value = '';
    refresh();
  };
  $('#ibAdd', mask).onclick = add;
  $('#ibText', mask).addEventListener('keydown', e => {
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); add(); }
  });
  refresh();
  setTimeout(() => $('#ibText', mask).focus(), 100);
}

document.addEventListener('DOMContentLoaded', async () => {
  Theme.init();
  NavMini.init();
  $('#btnGlobalSearch').onclick = globalSearch;
  $('#btnInbox').onclick = openInbox;
  document.addEventListener('keydown', e => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
      e.preventDefault();
      Palette.open();
    }
  });
  $all('#nav button[data-page]').forEach(b => b.onclick = () => showPage(b.dataset.page));
  $('#globalBook').onchange = e => App.setBook(e.target.value);
  document.addEventListener('keydown', e => {
    if ((e.ctrlKey || e.metaKey) && e.key === 's') {
      const active = $('#nav button.active');
      if (active?.dataset.page === 'writer' && $('#editor')) {
        e.preventDefault();
        Pages.writer.saveChapter();
      }
    }
  });
  await Promise.all([App.loadBooks(), App.loadTemplates()]);
  showPage(App.books.length ? 'home' : 'books');
});

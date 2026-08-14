/* 工作台仪表盘（v21）：启动首页 —— 今日进度 / 快捷入口 / 队列 / 最近生成 */
window.Pages = window.Pages || {};

Pages.home = {
  async render(main) {
    main.innerHTML = '<h2 class="page-title">🏠 工作台</h2><div class="page-sub">加载中…</div>';
    let writing = { books: [], daily: [] }, queue = { jobs: [] }, genlog = { log: [] };
    try {
      [writing, queue, genlog] = await Promise.all([
        api('/api/stats/writing'), api('/api/queue'), api('/api/maintenance/genlog?limit=6')]);
    } catch (_) {}
    const today = new Date().toISOString().slice(0, 10);
    const todayWords = (writing.daily.find(([d]) => d === today) || [0, 0])[1];
    const book = App.book();
    const wb = writing.books.find(b => b.id === App.currentBook);
    const running = queue.jobs.filter(j => j.status === 'running').length;
    const pending = queue.jobs.filter(j => j.status === 'pending').length;
    const hour = new Date().getHours();
    const greet = hour < 6 ? '夜深了，注意休息' : hour < 12 ? '早上好' : hour < 18 ? '下午好' : '晚上好';

    main.innerHTML = `
      <h2 class="page-title">🏠 工作台 <span class="muted">${greet}</span></h2>
      <div class="page-sub">${today} · 一切数据都在本地</div>
      <div class="grid3">
        <div class="card stat-card"><h3>📅 今日码字</h3>
          <p class="stat-num">${fmtNum(todayWords)}<span class="unit">字</span></p>
          <p class="muted">按章节保存日期统计</p>
        </div>
        <div class="card stat-card"><h3>📖 当前书籍</h3>
          ${book ? `<p class="stat-num" style="font-size:18px">${esc(book.name)}</p>
            <p class="muted">${wb ? `${wb.chapters} 章 · ${fmtNum(wb.total)} 字` : ''}
            ${wb?.target ? ` · 目标完成 ${Math.min(100, Math.round(wb.total / wb.target * 100))}%` : ''}</p>
            ${wb?.target ? `<div class="bar" style="margin-top:8px"><div style="width:${Math.min(100, Math.round(wb.total / wb.target * 100))}%"></div></div>` : ''}`
          : '<p class="muted">还没有书，去书架新建</p>'}
        </div>
        <div class="card stat-card"><h3>⏳ 批量队列</h3>
          <p class="stat-num">${running + pending}<span class="unit">个任务</span></p>
          <p class="muted">${running ? `✍️ ${running} 个生成中 · ` : ''}${pending} 个排队中</p>
        </div>
      </div>
      <div class="card"><h3>🚀 快捷入口</h3>
        <div class="row">
          <button class="btn" id="hmWrite">✍️ 继续写作</button>
          <button class="btn ghost" id="hmPlan">🗺 规划下一章</button>
          <button class="btn ghost" id="hmBrainstorm">💡 头脑风暴</button>
          <button class="btn ghost" id="hmInboxBtn">📥 记灵感</button>
          <button class="btn ghost" id="hmQueue">⏳ 批量生成</button>
        </div>
      </div>
      <div class="grid2">
        <div class="card"><h3>🧾 最近生成</h3>
          ${genlog.log.length ? `<table class="tbl">${genlog.log.map(g => `
            <tr><td class="muted">${esc(g.time.slice(5, 16))}</td><td>${esc(g.mode_name)}</td>
            <td>${esc(g.book || '—')}</td><td>${g.words ? fmtNum(g.words) + '字' : '—'}</td>
            <td>${g.ok ? '<span class="badge-ok">✓</span>' : '<span class="badge-err">✗</span>'}</td></tr>`).join('')}</table>`
          : '<p class="muted">暂无生成记录</p>'}
        </div>
        <div class="card"><h3>📚 全部书籍</h3>
          ${writing.books.length ? `<table class="tbl">${writing.books.map(b => `
            <tr><td><b>${esc(b.name)}</b></td><td>${b.chapters} 章</td><td>${fmtNum(b.total)} 字</td>
            <td>${b.target ? Math.min(100, Math.round(b.total / b.target * 100)) + '%' : '—'}</td></tr>`).join('')}</table>`
          : '<p class="muted">暂无书籍</p>'}
        </div>
      </div>`;

    $('#hmWrite').onclick = () => showPage('writer');
    $('#hmPlan').onclick = () => showPage('plans');
    $('#hmBrainstorm').onclick = () => showPage('brainstorm');
    $('#hmInboxBtn').onclick = () => openInbox();
    $('#hmQueue').onclick = () => showPage('queue');
  },
};

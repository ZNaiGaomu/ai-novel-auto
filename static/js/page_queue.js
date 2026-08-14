/* 批量任务：排队自动写多章 */
window.Pages = window.Pages || {};

Pages.queue = {
  timer: null,

  async render(main) {
    if (!App.requireBook()) return;
    const tplOpts = ['<option value="">（默认写作提示词）</option>']
      .concat(App.templates.map(t => `<option value="${esc(t.id)}">${esc(t.name)}</option>`)).join('');
    main.innerHTML = `
      <h2 class="page-title">⏳ 批量任务</h2>
      <div class="page-sub">排队自动写多章：生成 →（可选自动润色）→ 保存 → 摘要归档 全自动；链式加工在配置中心「批量任务」开启；重启可断点续跑</div>
      <div class="card">
        <h3>添加批量续写任务 <span class="muted">《${esc(App.book()?.name || '')}》</span></h3>
        <div class="grid3">
          <div><label class="f">起始章节号（0=自动接续）</label><input id="qStart" type="number" value="0" min="0"></div>
          <div><label class="f">连续章数（1-50）</label><input id="qCount" type="number" value="3" min="1" max="50"></div>
          <div><label class="f">每章目标字数</label><input id="qWords" type="number" value="3000" step="500"></div>
        </div>
        <label class="f">首章剧情走向（可空，后续章节由 AI 按大纲推进）</label>
        <textarea id="qDirection" rows="2"></textarea>
        <label class="f">提示词模板</label>
        <select id="qTpl">${tplOpts}</select>
        <div class="row" style="margin-top:10px">
          <button class="btn" id="btnAddJobs">＋ 加入队列</button>
          <span class="muted">批量参数（间隔秒数/自动摘要/自动校验）在配置中心调整</span>
        </div>
      </div>
      <div class="card">
        <div class="row" style="margin-bottom:10px">
          <h3 style="margin:0">任务队列</h3>
          <span class="muted" id="queueEta" style="flex:1"></span>
          <button class="btn ghost small" id="btnPause"></button>
          <button class="btn ghost small" id="btnClear">清理已完成</button>
        </div>
        <div id="jobList"></div>
      </div>`;

    $('#btnAddJobs').onclick = async () => {
      try {
        const tpl = App.templates.find(t => t.id === $('#qTpl').value) || null;
        const r = await api('/api/queue/add', { method: 'POST', body: {
          book_id: App.currentBook,
          start_num: Number($('#qStart').value) || 0,
          count: Number($('#qCount').value) || 1,
          target_words: Number($('#qWords').value) || 3000,
          direction: $('#qDirection').value.trim(),
          template: tpl,
        } });
        toast(`已加入 ${r.added} 个任务，从第 ${r.start_num} 章开始`, 'ok');
        this.refresh();
      } catch (e) { toast(e.message, 'err'); }
    };
    $('#btnClear').onclick = async () => { await api('/api/queue/finished', { method: 'DELETE' }); this.refresh(); };

    await this.refresh();
    clearInterval(this.timer);
    this.timer = setInterval(() => {
      if (!document.body.contains($('#jobList'))) { clearInterval(this.timer); return; }
      this.refresh();
    }, 4000);
  },

  async refresh() {
    let data;
    try { data = await api('/api/queue'); } catch (e) { return; }
    const btnPause = $('#btnPause');
    if (btnPause) {
      btnPause.textContent = data.paused ? '▶ 恢复队列' : '⏸ 暂停队列';
      btnPause.onclick = async () => {
        await api(data.paused ? '/api/queue/resume' : '/api/queue/pause', { method: 'POST' });
        this.refresh();
      };
    }
    const list = $('#jobList');
    if (!list) return;
    // 三批R3：按已完成任务平均耗时估算剩余时间
    const doneJobs = data.jobs.filter(j => j.status === 'done' && j.elapsed);
    const pendingN = data.jobs.filter(j => j.status === 'pending').length
                   + data.jobs.filter(j => j.status === 'running').length;
    const etaEl = $('#queueEta');
    if (etaEl) {
      if (doneJobs.length && pendingN) {
        const avg = doneJobs.reduce((s, j) => s + j.elapsed, 0) / doneJobs.length;
        const eta = Math.round(avg * pendingN);
        etaEl.textContent = `预计剩余 ≈ ${eta >= 60 ? Math.round(eta / 60) + ' 分钟' : eta + ' 秒'}（均 ${Math.round(avg)}s/章 × ${pendingN} 章）`;
      } else {
        etaEl.textContent = '';
      }
    }
    const statusBadge = j => {
      if (j.status === 'running' && j.started_at) {
        const sec = Math.max(0, Math.round(Date.now() / 1000 - j.started_at));
        return `<span class="badge-warn">✍️ 生成中 ${sec}s</span>`;
      }
      if (j.status === 'done' && j.elapsed) {
        return `<span class="badge-ok">✅ 完成（${j.elapsed}s）</span>`;
      }
      return {
        pending: '<span class="muted">等待中</span>',
        running: '<span class="badge-warn">✍️ 生成中…</span>',
        done: '<span class="badge-ok">✅ 完成</span>',
        error: '<span class="badge-err">❌ 失败</span>',
        cancelled: '<span class="muted">已取消</span>',
      }[j.status] || j.status;
    };
    list.innerHTML = data.jobs.length
      ? `<table class="tbl"><tr><th>书籍</th><th>章节</th><th>状态</th><th>字数</th><th>备注</th><th></th></tr>
        ${data.jobs.map(j => `<tr>
          <td>${esc(j.book_id)}</td>
          <td>第 ${j.num} 章</td>
          <td>${statusBadge(j)}</td>
          <td>${j.words ? fmtNum(j.words) : '—'}${j.polished ? ' <span class="tag">已润色</span>' : ''}</td>
          <td class="muted" style="max-width:300px">${esc(j.error || '')}</td>
          <td>${['pending', 'error'].includes(j.status) ? `<button class="btn small ghost act-cancel" data-id="${j.id}">取消</button>` : ''}</td>
        </tr>`).join('')}</table>`
      : '<div class="muted">队列为空</div>';
    $all('.act-cancel', list).forEach(b => b.onclick = async () => {
      try { await api(`/api/queue/${b.dataset.id}`, { method: 'DELETE' }); this.refresh(); }
      catch (e) { toast(e.message, 'err'); }
    });
  },
};

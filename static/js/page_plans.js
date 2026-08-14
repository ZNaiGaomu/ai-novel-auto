/* 剧情规划板：结构化的每章细纲卡（v11） */
window.Pages = window.Pages || {};

Pages.plans = {
  async render(main) {
    if (!App.requireBook()) return;
    const bid = encodeURIComponent(App.currentBook);
    main.innerHTML = `
      <h2 class="page-title">🗺 剧情规划板 <span class="muted">《${esc(App.book()?.name || '')}》</span></h2>
      <div class="page-sub">给每一章建一张细纲卡（目标/节拍/钩子）；写该章时自动精准注入，比在大纲文本里"找第N章"可靠得多</div>
      <div class="row" style="margin-bottom:14px">
        <button class="btn" id="btnNewPlan">＋ 新建细纲卡</button>
        <span class="muted">已写章节自动标记 ✅；细纲卡可先于章节存在（先规划后写）</span>
      </div>
      <div class="book-grid" id="planGrid"></div>`;

    let plans = {}, chapters = [];
    try {
      const [p, c] = await Promise.all([
        api(`/api/books/${bid}/plans`),
        api(`/api/books/${bid}/chapters`)]);
      plans = p.plans;
      chapters = c.chapters;
    } catch (e) { toast(e.message, 'err'); return; }
    const written = new Set(chapters.map(c => c.num));
    const nums = [...new Set([...Object.keys(plans).map(Number), ...chapters.map(c => c.num)])].sort((a, b) => a - b);

    $('#planGrid').innerHTML = nums.map(n => {
      const plan = plans[String(n)] || {};
      const done = written.has(n);
      const ch = chapters.find(c => c.num === n);
      return `<div class="book-card" data-n="${n}">
        <div class="bname">${done ? '✅' : '📝'} 第${n}章 ${esc(plan.title || (ch?.title || '').replace(/^第\d+章\s*/, ''))}</div>
        ${plan.goal ? `<p style="margin:6px 0"><span class="tag">目标</span>${esc(plan.goal.slice(0, 50))}</p>` : ''}
        ${plan.beats ? `<p class="muted" style="margin:6px 0">${esc(plan.beats.slice(0, 80))}…</p>` : ''}
        ${plan.hook ? `<p style="margin:6px 0"><span class="tag">钩子</span>${esc(plan.hook.slice(0, 40))}</p>` : ''}
        ${!plan.goal && !plan.beats ? '<p class="muted" style="margin:6px 0">（暂无细纲，点击补写）</p>' : ''}
        <div class="muted">${done ? `已写 ${fmtNum(ch?.words || 0)} 字` : '待写'}</div>
      </div>`;
    }).join('') || '<div class="muted">点「新建细纲卡」开始规划</div>';

    $all('#planGrid .book-card').forEach(card =>
      card.onclick = () => this.editDialog(Number(card.dataset.n), plans[card.dataset.n] || {}));
    $('#btnNewPlan').onclick = () => {
      const next = nums.length ? Math.max(...nums) + 1 : 1;
      this.editDialog(next, {});
    };
  },

  editDialog(num, plan) {
    const bid = encodeURIComponent(App.currentBook);
    openModal(`第 ${num} 章细纲卡`, `
      <div class="row">
        <div style="width:110px"><label class="f">章节号</label><input id="plNum" type="number" min="1" value="${num}"></div>
        <div style="flex:1"><label class="f">章节标题（可空）</label><input id="plTitle" value="${esc(plan.title || '')}"></div>
      </div>
      <label class="f">本章目标（一句话：这章要达成什么）</label>
      <input id="plGoal" value="${esc(plan.goal || '')}" placeholder="例如：主角与神秘商人完成第一笔交易，代价埋雷">
      <label class="f">剧情节拍（发生什么，按顺序）</label>
      <textarea id="plBeats" rows="5" placeholder="1. 商人开价：十年寿命&#10;2. 主角砍价过程展现智谋&#10;3. 成交瞬间异变突生">${esc(plan.beats || '')}</textarea>
      <label class="f">章末钩子</label>
      <input id="plHook" value="${esc(plan.hook || '')}" placeholder="例如：商人的真实身份露出一角">`,
      [{ label: '删除', cls: 'danger', onClick: async (m, close) => {
        await api(`/api/books/${bid}/plans/${num}`, { method: 'DELETE' });
        close();
        toast('细纲卡已删除', 'ok');
        this.render($('#main'));
      } },
      { label: '保存', onClick: async (m, close) => {
        const newNum = Number($('#plNum', m).value) || num;
        const body = {
          title: $('#plTitle', m).value, goal: $('#plGoal', m).value,
          beats: $('#plBeats', m).value, hook: $('#plHook', m).value,
        };
        try {
          await api(`/api/books/${bid}/plans/${newNum}`, { method: 'PUT', body });
          if (newNum !== num) await api(`/api/books/${bid}/plans/${num}`, { method: 'DELETE' });
          close();
          toast(`第 ${newNum} 章细纲已保存，写作时自动注入`, 'ok');
          this.render($('#main'));
        } catch (e) { toast(e.message, 'err'); }
      } }]);
  },
};

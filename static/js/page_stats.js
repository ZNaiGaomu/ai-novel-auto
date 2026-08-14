/* 统计：token 用量与预算 */
window.Pages = window.Pages || {};

Pages.stats = {
  async render(main) {
    main.innerHTML = '<h2 class="page-title">📊 统计</h2><div class="page-sub">加载中…</div>';
    let data, writing;
    let genlog = { log: [] };
    try {
      [data, writing, genlog] = await Promise.all([
        api('/api/stats'), api('/api/stats/writing'), api('/api/maintenance/genlog')]);
    } catch (e) { main.innerHTML += `<p class="badge-err">${esc(e.message)}</p>`; return; }

    const u = data.usage;
    const days = Object.entries(u.days || {}).sort((a, b) => b[0].localeCompare(a[0])).slice(0, 14);
    const dailyPct = data.daily_limit ? Math.min(100, Math.round(data.today_tokens / data.daily_limit * 100)) : 0;

    const writingHtml = `
      <div class="grid2">
        <div class="card"><h3>✍️ 写作统计</h3>
          <table class="tbl"><tr><th>书籍</th><th>章数</th><th>总字数</th><th>平均/章</th><th>目标进度</th></tr>
          ${writing.books.map(b => {
            const pct = b.target ? Math.min(100, Math.round(b.total / b.target * 100)) + '%' : '—';
            return `<tr><td>${esc(b.name)}</td><td>${b.chapters}</td><td>${fmtNum(b.total)}</td>
              <td>${fmtNum(b.avg)}<span class="muted">（${fmtNum(b.min)}~${fmtNum(b.max)}）</span></td><td>${pct}</td></tr>`;
          }).join('') || '<tr><td colspan="5" class="muted">暂无书籍</td></tr>'}
          </table>
        </div>
        <div class="card"><h3>📅 近 30 天写作量 <span class="muted">按章节最后保存日期统计</span></h3>
          ${writing.daily.length ? (() => {
            const max = Math.max(...writing.daily.map(([, w]) => w), 1);
            return `<div class="spark">${writing.daily.map(([d, w]) => `
              <div class="sp-col" title="${d}：${fmtNum(w)} 字">
                <div class="sp-bar" style="height:${Math.max(2, Math.round(w / max * 74))}px"></div>
                <div class="sp-lbl">${d.slice(5)}</div></div>`).join('')}</div>`;
          })() : '<p class="muted">暂无数据</p>'}
        </div>
      </div>`;

    main.innerHTML = `
      <h2 class="page-title">📊 统计</h2>
      <div class="page-sub">写作产出 + token 用量（估算）；预算护栏在配置中心设置</div>
      ${writingHtml}
      <div class="grid3">
        <div class="card"><h3>累计总量</h3>
          <p class="stat-num">${fmtNum(u.total.in + u.total.out)}<span class="unit">tokens</span></p>
          <p class="muted">输入 ${fmtNum(u.total.in)} · 输出 ${fmtNum(u.total.out)} · 调用 ${u.total.calls} 次
          ${data.total_cost ? `<br>估算成本 <b class="badge-warn">¥${data.total_cost}</b>（按档案单价）` : ''}</p>
        </div>
        <div class="card"><h3>今日用量</h3>
          <p class="stat-num">${fmtNum(data.today_tokens)}<span class="unit">tokens</span></p>
          ${data.daily_limit ? `<div class="bar" style="margin-top:8px"><div style="width:${dailyPct}%"></div></div>
            <p class="muted" style="margin-top:4px">今日预算 ${fmtNum(data.daily_limit)}（已用 ${dailyPct}%）</p>` : '<p class="muted">未设每日预算上限</p>'}
        </div>
        <div class="card"><h3>预算护栏</h3>
          <p class="muted">每日上限：${data.daily_limit ? fmtNum(data.daily_limit) : '不限'}<br>
          单书上限：${data.per_book_limit ? fmtNum(data.per_book_limit) : '不限'}<br>
          在配置中心可为每个档案填单价，自动估算花费</p>
        </div>
      </div>
      <div class="grid2">
        <div class="card"><h3>按模型档案</h3>
          <table class="tbl"><tr><th>档案</th><th>输入</th><th>输出</th><th>调用</th><th>估算成本</th></tr>
          ${Object.entries(u.by_profile || {}).map(([pid, b]) => {
            const p = data.profiles[pid] || {};
            return `<tr><td>${esc(p.name || pid)}</td><td>${fmtNum(b.in)}</td><td>${fmtNum(b.out)}</td><td>${b.calls}</td>
            <td>${p.has_price ? '¥' + p.cost : '<span class="muted">未设单价</span>'}</td></tr>`;
          }).join('') || '<tr><td colspan="5" class="muted">暂无</td></tr>'}
          </table>
        </div>
        <div class="card"><h3>按书籍</h3>
          <table class="tbl"><tr><th>书籍</th><th>输入</th><th>输出</th><th>调用</th></tr>
          ${Object.entries(u.by_book || {}).map(([bid, b]) => `
            <tr><td>${esc(bid)}</td><td>${fmtNum(b.in)}</td><td>${fmtNum(b.out)}</td><td>${b.calls}</td></tr>`).join('') || '<tr><td colspan="4" class="muted">暂无</td></tr>'}
          </table>
        </div>
      </div>
      <div class="card"><h3>🧾 生成历史（最近 ${genlog.log.length} 条）</h3>
        ${genlog.log.length ? `<table class="tbl"><tr><th>时间</th><th>操作</th><th>书籍</th><th>产出</th><th>模型</th><th>耗时</th><th>状态</th></tr>
          ${genlog.log.slice(0, 30).map(g => `<tr>
            <td class="muted">${esc(g.time)}</td><td>${esc(g.mode_name)}</td>
            <td>${esc(g.book || '—')}</td><td>${g.words ? fmtNum(g.words) + ' 字' : '—'}</td>
            <td class="muted">${esc(g.profile || '—')}</td><td>${g.seconds}s</td>
            <td>${g.ok ? '<span class="badge-ok">成功</span>' : `<span class="badge-err" title="${esc(g.note)}">失败</span>`}</td>
          </tr>`).join('')}</table>` : '<p class="muted">暂无生成记录（每次 AI 生成自动留档，最多 500 条）</p>'}
      </div>
      <div class="card"><h3>近 14 天趋势</h3>
        ${(() => {
          if (!days.length) return '<p class="muted">暂无数据</p>';
          const asc = [...days].reverse();
          const max = Math.max(...asc.map(([, b]) => b.in + b.out), 1);
          return `<div class="spark">${asc.map(([d, b]) => {
            const total = b.in + b.out;
            const h = Math.max(2, Math.round(total / max * 74));
            return `<div class="sp-col" title="${d}：${fmtNum(total)} tokens · ${b.calls} 次调用">
              <div class="sp-bar" style="height:${h}px"></div>
              <div class="sp-lbl">${d.slice(5)}</div></div>`;
          }).join('')}</div>`;
        })()}
        <table class="tbl" style="margin-top:10px"><tr><th>日期</th><th>输入</th><th>输出</th><th>调用</th></tr>
        ${days.map(([d, b]) => `<tr><td>${d}</td><td>${fmtNum(b.in)}</td><td>${fmtNum(b.out)}</td><td>${b.calls}</td></tr>`).join('') || '<tr><td colspan="4" class="muted">暂无</td></tr>'}
        </table>
      </div>`;
  },
};

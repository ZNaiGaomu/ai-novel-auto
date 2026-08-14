/* 配置中心：API 档案、角色分工、生成参数、上下文预算、护栏、批量、RAG、敏感词 */
window.Pages = window.Pages || {};

Pages.config = {
  cfg: null,
  roleNames: {},
  dirty: false,   // 迭代一：改动未保存标记，切页/关闭前提醒

  async render(main) {
    main.innerHTML = '<h2 class="page-title">⚙️ 配置中心</h2><div class="page-sub">加载中…</div>';
    try {
      const r = await api('/api/config');
      this.cfg = r.config;
      this.roleNames = r.role_names;
    } catch (e) { main.innerHTML += `<p class="badge-err">${esc(e.message)}</p>`; return; }
    const c = this.cfg;

    main.innerHTML = `
      <h2 class="page-title">⚙️ 配置中心</h2>
      <div class="page-sub">所有配置保存在本地 data/config/config.json；密钥不出本机</div>

      <div class="card">
        <div class="row" style="margin-bottom:10px">
          <h3 style="margin:0;flex:1">🔑 API 档案（URL + Key + 模型名）</h3>
          <button class="btn ghost small" id="btnExportCfg" title="备份全部配置为 JSON 文件">⬇ 备份配置</button>
          <button class="btn ghost small" id="btnImportCfg" title="从备份文件恢复配置">⬆ 恢复配置</button>
          <input type="file" id="cfgFile" accept=".json" style="display:none">
          <button class="btn small" id="btnAddProfile">＋ 添加档案</button>
        </div>
        <p class="muted" style="margin-bottom:10px">兼容 OpenAI 通用格式（GPT/豆包/通义/Grok/中转）与 Anthropic 原生格式（Claude），格式可自动识别。</p>
        <div id="profileList"></div>
      </div>

      <div class="card">
        <h3>🧑‍🤝‍🧑 角色分工（多模型流水线）</h3>
        <p class="muted" style="margin-bottom:10px">每个环节一条<b>模型链</b>（槽位数量不限，1→N 有序）：失败自动切下一槽。策略可选<b>故障转移</b>（总是从 1 号开始）或<b>轮询</b>（每次请求换一个起点分摊负载，失败仍顺延）。未配置的环节自动沿用「正文写作」的链。</p>
        <div class="grid2" id="roleGrid"></div>
      </div>

      <details class="adv">
      <summary>⚙ 高级参数（生成 / 上下文预算 / 护栏 / 批量 / RAG / 敏感词 —— 点开配置）</summary>
      <div class="grid2">
        <div class="card">
          <h3>🎛 生成参数</h3>
          <label class="f">温度 temperature（0-2，越高越有创造性）</label>
          <input id="gTemp" type="number" step="0.1" min="0" max="2" value="${c.generation.temperature}">
          <label class="f">单次最大输出 tokens</label>
          <input id="gMaxOut" type="number" value="${c.generation.max_output_tokens}">
          <label class="f">请求超时（秒）</label>
          <input id="gTimeout" type="number" value="${c.generation.timeout_sec}">
          <label class="f">失败重试次数（每个档案）</label>
          <input id="gRetries" type="number" min="0" max="5" value="${c.generation.retries}">
          <label class="f">默认目标字数/章</label>
          <input id="gWords" type="number" value="${c.generation.target_words_default}">
        </div>
        <div class="card">
          <h3>📏 上下文注入预算（token）</h3>
          <p class="muted">写章节时各板块最多占用的上下文额度，按模型窗口大小调整</p>
          ${[['bible', '写作圣经'], ['characters', '人物设定'], ['worldview', '世界观'], ['outline', '大纲'],
             ['summaries', '前情摘要链'], ['prev_chapter', '上一章全文'], ['rag', 'RAG 检索'], ['references', '参考范文']]
            .map(([k, n]) => `<label class="f">${n}</label><input class="budget" data-k="${k}" type="number" value="${c.generation.context_budget[k]}">`).join('')}
        </div>
      </div>

      <div class="grid3">
        <div class="card">
          <h3>💰 成本护栏</h3>
          <label class="f">每日 token 上限（0=不限）</label>
          <input id="limDaily" type="number" value="${c.limits.daily_token_limit}">
          <label class="f">单书 token 上限（0=不限）</label>
          <input id="limBook" type="number" value="${c.limits.per_book_token_limit}">
        </div>
        <div class="card">
          <h3>⏳ 批量任务</h3>
          <label class="f">章间间隔（秒）</label>
          <input id="bPause" type="number" value="${c.batch.pause_between_sec}">
          <label class="f"><input type="checkbox" id="bSummary" style="width:auto" ${c.batch.auto_summary ? 'checked' : ''}> 每章完成后自动归档摘要</label>
          <label class="f"><input type="checkbox" id="bPolish" style="width:auto" ${c.batch.auto_polish ? 'checked' : ''}> 每章生成后自动润色（走润色模型，原始稿留历史版本）</label>
          <label class="f"><input type="checkbox" id="bValidate" style="width:auto" ${c.batch.auto_validate ? 'checked' : ''}> 每章完成后自动校验（耗 token）</label>
        </div>
        <div class="card">
          <h3>📡 RAG 参数</h3>
          <label class="f">切片大小（字）</label>
          <input id="rSize" type="number" value="${c.rag.chunk_size}">
          <label class="f">切片重叠（字）</label>
          <input id="rOverlap" type="number" value="${c.rag.chunk_overlap}">
          <label class="f">检索返回条数 top_k</label>
          <input id="rTopK" type="number" value="${c.rag.top_k}">
        </div>
      </div>

      <div class="card">
        <h3>🚫 敏感词表（一行一个；写「词=替换词」可离线合规改写，只写词则替换为*）</h3>
        <textarea id="sensWords" rows="5" placeholder="违禁词甲&#10;违禁词乙=和谐词">${esc((c.sensitive_words || []).join('\n'))}</textarea>
      </div>
      </details>

      <div class="card">
        <h3>🛡 数据维护</h3>
        <div class="row">
          <button class="btn ghost" id="btnBackupBook">📦 备份当前书籍（zip）</button>
          <button class="btn ghost" id="btnBackupAll">🗄 备份全站数据（zip）</button>
          <button class="btn ghost" id="btnCheckData">🩺 数据体检</button>
        </div>
        <div id="checkResult" style="margin-top:10px"></div>
        <p class="muted" style="margin-top:8px">备份 zip 同时保存到 data/backups/ 目录；体检可发现并修复章节索引与素材索引的不一致。</p>
      </div>

      <div class="row" style="margin:6px 0 30px">
        <button class="btn" id="btnSaveCfg" style="padding:10px 30px">💾 保存全部配置</button>
      </div>`;

    $('#btnAddProfile').onclick = () => this.profileDialog(null);
    $('#btnSaveCfg').onclick = () => this.saveAll();
    this.dirty = false;
    $('#main').addEventListener('input', () => { this.dirty = true; });
    if (!window._cfgUnloadGuard) {
      window._cfgUnloadGuard = true;
      window.addEventListener('beforeunload', e => {
        if (Pages.config.dirty) { e.preventDefault(); e.returnValue = ''; }
      });
    }
    $('#btnExportCfg').onclick = () => {
      openModal('备份配置', '<p>是否在备份文件中包含 API Key？</p><p class="muted">不包含时恢复会自动沿用本机已有的 Key，更安全；包含则可完整迁移到另一台电脑。</p>',
        [{ label: '不含 Key（推荐）', onClick: async (m, close) => {
          const r = await api('/api/config/export');
          download('AI小说工作站配置备份.json', JSON.stringify(r.config, null, 2));
          close();
        } },
        { label: '包含 Key', cls: 'ghost', onClick: async (m, close) => {
          const r = await api('/api/config/export?with_keys=true');
          download('AI小说工作站配置备份_含密钥.json', JSON.stringify(r.config, null, 2));
          close();
        } }]);
    };
    $('#btnImportCfg').onclick = () => $('#cfgFile').click();
    $('#cfgFile').onchange = async e => {
      const f = e.target.files[0];
      if (!f) return;
      try {
        const cfg = JSON.parse(await f.text());
        const r = await api('/api/config/import', { method: 'POST', body: { config: cfg } });
        this.cfg = r.config;
        toast('配置已恢复', 'ok');
        this.render($('#main'));
      } catch (err) { toast('恢复失败：' + err.message, 'err'); }
    };
    $('#btnBackupBook').onclick = () => {
      if (!App.currentBook) return toast('请先选择书籍', 'warn');
      window.open(`/api/maintenance/backup/book/${encodeURIComponent(App.currentBook)}`);
    };
    $('#btnBackupAll').onclick = () => window.open('/api/maintenance/backup/all');
    $('#btnCheckData').onclick = async () => {
      const box = $('#checkResult');
      box.innerHTML = '<span class="muted">体检中…</span>';
      try {
        const r = await api('/api/maintenance/check');
        if (r.healthy) {
          box.innerHTML = '<span class="badge-ok">✅ 数据健康，未发现问题</span>';
          return;
        }
        box.innerHTML = `
          <table class="tbl"><tr><th>书籍</th><th>问题</th><th>详情</th></tr>
          ${r.issues.map(i => `<tr><td>${esc(i.book)}</td><td class="badge-warn">${esc(i.type)}</td><td class="muted">${esc(i.detail)}</td></tr>`).join('')}
          </table>
          <button class="btn small" id="btnRepair" style="margin-top:8px">🔧 一键修复</button>`;
        $('#btnRepair').onclick = async () => {
          const rr = await api('/api/maintenance/repair', { method: 'POST' });
          toast(`修复完成（处理 ${rr.fixed} 项）`, 'ok');
          $('#btnCheckData').click();
        };
      } catch (e) { box.innerHTML = `<span class="badge-err">${esc(e.message)}</span>`; }
    };
    this.renderProfiles();
    this.renderRoles();
  },

  renderProfiles() {
    const list = $('#profileList');
    const profiles = this.cfg.api_profiles;
    list.innerHTML = profiles.length
      ? `<table class="tbl"><tr><th>名称</th><th>API 地址</th><th>模型</th><th>格式</th><th>Key</th><th></th></tr>
        ${profiles.map((p, i) => `<tr>
          <td><b>${esc(p.name || '未命名')}</b></td>
          <td class="muted" style="max-width:220px;overflow:hidden;text-overflow:ellipsis">${esc(p.base_url)}</td>
          <td>${esc(p.model)}</td>
          <td><span class="tag">${esc(p.api_format || 'auto')}</span></td>
          <td class="muted">${p.api_key ? '●●●●' + esc(p.api_key.slice(-4)) : '<span class="badge-warn">未填</span>'}</td>
          <td class="row" style="flex-wrap:nowrap">
            <button class="btn small ghost act-test" data-i="${i}">测试</button>
            <button class="btn small ghost act-edit" data-i="${i}">编辑</button>
            <button class="btn small ghost act-copy" data-i="${i}" title="复制一份此档案">复制</button>
            <button class="btn small danger act-del" data-i="${i}">删</button>
          </td></tr>`).join('')}</table>`
      : '<div class="muted">还没有档案 —— 点击「添加档案」填入你的 API 地址 + Key + 模型名</div>';
    $all('.act-edit', list).forEach(b => b.onclick = () => this.profileDialog(Number(b.dataset.i)));
    $all('.act-copy', list).forEach(b => b.onclick = () => {
      const src = this.cfg.api_profiles[Number(b.dataset.i)];
      this.cfg.api_profiles.push({ ...src, id: '', name: src.name + '-副本' });
      this.renderProfiles();
      this.renderRoles();
      toast('已复制，点「保存全部配置」生效', 'warn');
    });
    $all('.act-del', list).forEach(b => b.onclick = () => {
      const p = this.cfg.api_profiles[Number(b.dataset.i)];
      if (!confirm(`删除档案「${p.name}」？`)) return;
      this.cfg.api_profiles.splice(Number(b.dataset.i), 1);
      this.renderProfiles();
      this.renderRoles();
      toast('已从列表移除，点「保存全部配置」生效', 'warn');
    });
    $all('.act-test', list).forEach(b => b.onclick = async () => {
      const p = this.cfg.api_profiles[Number(b.dataset.i)];
      b.textContent = '测试中…';
      b.disabled = true;
      try {
        const r = await api('/api/config/test', { method: 'POST', body: { profile: p } });
        if (r.ok) toast(`✅ 连通正常，模型回复：${r.reply}`, 'ok');
        else toast(`❌ 连接失败：${r.error}`, 'err', 8000);
      } catch (e) { toast(e.message, 'err'); }
      b.textContent = '测试';
      b.disabled = false;
    });
  },

  profileDialog(index) {
    const p = index === null ? {} : this.cfg.api_profiles[index];
    openModal(index === null ? '添加 API 档案' : '编辑 API 档案', `
      <label class="f">档案名称 *（如：Claude写作、GPT润色、豆包高速）</label>
      <input id="pName" value="${esc(p.name || '')}">
      <label class="f">API 地址 *（填到域名或 /v1 即可，如 https://api.xxx.com/v1）</label>
      <input id="pUrl" value="${esc(p.base_url || '')}" placeholder="https://api.example.com/v1">
      <label class="f">API Key *</label>
      <input id="pKey" value="${esc(p.api_key || '')}" placeholder="sk-...">
      <label class="f">模型名称 *（如 claude-sonnet-4-5 / gpt-4o / doubao-pro）</label>
      <input id="pModel" value="${esc(p.model || '')}">
      <label class="f">接口格式</label>
      <select id="pFormat">
        <option value="auto" ${(p.api_format || 'auto') === 'auto' ? 'selected' : ''}>自动识别（推荐）</option>
        <option value="openai" ${p.api_format === 'openai' ? 'selected' : ''}>OpenAI 通用格式</option>
        <option value="anthropic" ${p.api_format === 'anthropic' ? 'selected' : ''}>Anthropic 原生格式</option>
      </select>
      <div class="grid2">
        <div><label class="f">输入单价（元/百万token，可空）</label>
          <input id="pPriceIn" type="number" step="0.01" value="${esc(p.price_in ?? '')}" placeholder="用于统计页成本估算"></div>
        <div><label class="f">输出单价（元/百万token，可空）</label>
          <input id="pPriceOut" type="number" step="0.01" value="${esc(p.price_out ?? '')}"></div>
      </div>
      <label class="f">模型上下文窗口（tokens，可空=默认128k；用于自动压缩注入预算防超限）</label>
      <input id="pCtxWin" type="number" step="1000" value="${esc(p.context_window ?? '')}" placeholder="例如 32000 / 128000 / 200000">
      <label class="f">备注（可空）</label>
      <input id="pNote" value="${esc(p.notes || '')}">`,
      [{ label: '确定', onClick: (mask, close) => {
        const entry = {
          id: p.id || '',
          name: $('#pName', mask).value.trim(),
          base_url: $('#pUrl', mask).value.trim(),
          api_key: $('#pKey', mask).value.trim(),
          model: $('#pModel', mask).value.trim(),
          api_format: $('#pFormat', mask).value,
          price_in: Number($('#pPriceIn', mask).value) || 0,
          price_out: Number($('#pPriceOut', mask).value) || 0,
          context_window: Number($('#pCtxWin', mask).value) || 0,
          notes: $('#pNote', mask).value.trim(),
        };
        if (!entry.name || !entry.base_url || !entry.model) return toast('名称、地址、模型名必填', 'warn');
        if (index === null) this.cfg.api_profiles.push(entry);
        else this.cfg.api_profiles[index] = entry;
        close();
        this.renderProfiles();
        this.renderRoles();
        toast('已更新，点「保存全部配置」生效', 'warn');
      } }]);
  },

  renderRoles() {
    const grid = $('#roleGrid');
    const profiles = this.cfg.api_profiles;
    const opts = sel => ['<option value="">（选择档案）</option>']
      .concat(profiles.map(p => `<option value="${esc(p.id)}" ${p.id === sel ? 'selected' : ''}>${esc(p.name || p.model)}</option>`)).join('');
    grid.innerHTML = Object.entries(this.roleNames).map(([key, name]) => {
      const role = this.cfg.roles[key] || { chain: [], strategy: 'failover' };
      const chain = role.chain || [];
      const rows = (chain.length ? chain : ['']).map((pid, i) => `
        <div class="row" style="margin-bottom:5px">
          <span class="muted" style="width:18px">${i + 1}.</span>
          <select class="role-slot" data-role="${key}" data-i="${i}" style="flex:1">${opts(pid)}</select>
          <button class="btn small ghost role-del" data-role="${key}" data-i="${i}" title="删除此槽位">✕</button>
        </div>`).join('');
      return `<div class="role-box" data-role="${key}">
        <label class="f"><b>${esc(name)}</b>${key === 'embedding' ? '（需支持 /embeddings，不配置则 RAG 用关键词模式）' : ''}</label>
        ${rows}
        <div class="row">
          <button class="btn small ghost role-add" data-role="${key}">＋ 加槽位</button>
          <select class="role-strategy" data-role="${key}" style="width:auto" title="多槽位时的调度策略">
            <option value="failover" ${role.strategy !== 'round_robin' ? 'selected' : ''}>故障转移（按 1→N 顺序）</option>
            <option value="round_robin" ${role.strategy === 'round_robin' ? 'selected' : ''}>轮询（每次换起点，失败顺延）</option>
          </select>
        </div>
      </div>`;
    }).join('');

    const syncFromDom = () => {
      // 把当前 DOM 状态收进 cfg（供加/删槽位后重绘）
      Object.keys(this.roleNames).forEach(key => {
        const box = grid.querySelector(`.role-box[data-role="${key}"]`);
        if (!box) return;
        this.cfg.roles[key] = {
          chain: $all('.role-slot', box).map(s => s.value).filter(Boolean),
          strategy: $('.role-strategy', box).value,
        };
      });
    };
    $all('.role-add', grid).forEach(b => b.onclick = () => {
      syncFromDomWithEmpty();
      this.cfg.roles[b.dataset.role].chain.push('');
      this.renderRoles();
    });
    const syncFromDomWithEmpty = () => {
      Object.keys(this.roleNames).forEach(key => {
        const box = grid.querySelector(`.role-box[data-role="${key}"]`);
        if (!box) return;
        this.cfg.roles[key] = {
          chain: $all('.role-slot', box).map(s => s.value),
          strategy: $('.role-strategy', box).value,
        };
      });
    };
    $all('.role-del', grid).forEach(b => b.onclick = () => {
      syncFromDom();
      const role = this.cfg.roles[b.dataset.role];
      role.chain.splice(Number(b.dataset.i), 1);
      this.renderRoles();
    });
  },

  saveAll() {
    const c = this.cfg;
    Object.keys(this.roleNames).forEach(key => {
      const box = document.querySelector(`.role-box[data-role="${key}"]`);
      if (!box) return;
      c.roles[key] = {
        chain: $all('.role-slot', box).map(s => s.value).filter(Boolean),
        strategy: $('.role-strategy', box).value,
      };
    });
    c.generation.temperature = Number($('#gTemp').value);
    c.generation.max_output_tokens = Number($('#gMaxOut').value);
    c.generation.timeout_sec = Number($('#gTimeout').value);
    c.generation.retries = Number($('#gRetries').value);
    c.generation.target_words_default = Number($('#gWords').value);
    $all('.budget').forEach(i => { c.generation.context_budget[i.dataset.k] = Number(i.value); });
    c.limits.daily_token_limit = Number($('#limDaily').value);
    c.limits.per_book_token_limit = Number($('#limBook').value);
    c.batch.pause_between_sec = Number($('#bPause').value);
    c.batch.auto_summary = $('#bSummary').checked;
    c.batch.auto_polish = $('#bPolish').checked;
    c.batch.auto_validate = $('#bValidate').checked;
    c.rag.chunk_size = Number($('#rSize').value);
    c.rag.chunk_overlap = Number($('#rOverlap').value);
    c.rag.top_k = Number($('#rTopK').value);
    c.sensitive_words = $('#sensWords').value.split('\n').map(s => s.trim()).filter(Boolean);
    api('/api/config', { method: 'PUT', body: { config: c } })
      .then(r => { this.cfg = r.config; this.dirty = false; this.renderProfiles(); this.renderRoles(); toast('✅ 全部配置已保存', 'ok'); })
      .catch(e => toast(e.message, 'err'));
  },
};

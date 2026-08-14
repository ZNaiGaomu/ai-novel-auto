/* 写作台：章节管理 + 编辑器 + AI 生成面板（六大模式，流式输出）
   v2 新增：选中片段处理、生成结果对比视图、草稿自动保存恢复、Ctrl+S 保存 */
window.Pages = window.Pages || {};

Pages.writer = {
  state: { chapters: [], currentNum: null, abort: null, genText: '', dirty: false,
           sel: null, srcText: '', draftTimer: null },

  draftKey() { return `draft:${App.currentBook}:${this.state.currentNum ?? 'new'}`; },

  saveDraft() {
    const ed = $('#editor');
    if (!ed || !this.state.dirty) return;
    localStorage.setItem(this.draftKey(), JSON.stringify(
      { text: ed.value, title: $('#chapTitle').value, time: Date.now() }));
    // 三批R1：记录光标位置（配合位置记忆）
    if (this.state.currentNum !== null) {
      localStorage.setItem(`cursor:${App.currentBook}:${this.state.currentNum}`,
        String(ed.selectionStart || 0));
    }
    const hint = $('#draftHint');
    if (hint) hint.textContent = '草稿已暂存 ' + new Date().toLocaleTimeString();
    // 三批R1：真·自动保存 —— 开启后直接落盘服务器（历史版本照常备份）
    if (localStorage.getItem('autoSaveOn') === '1' && this.state.currentNum !== null
        && ed.value.trim()) {
      this.saveChapter(true);
    }
  },

  tryRestoreDraft(savedUpdated) {
    const raw = localStorage.getItem(this.draftKey());
    if (!raw) return;
    let draft;
    try { draft = JSON.parse(raw); } catch (_) { return; }
    // 二批R2修复：章节保存时间晚于草稿时间 → 草稿已过期（用户曾主动删减再保存），
    // 静默丢弃，不再弹"恢复更长的旧草稿"误导覆盖新内容
    if (savedUpdated && draft.time) {
      const savedTs = new Date(savedUpdated.replace(/-/g, '/')).getTime();
      if (savedTs && savedTs >= draft.time) {
        localStorage.removeItem(this.draftKey());
        return;
      }
    }
    const cur = $('#editor').value;
    if (draft.text && draft.text !== cur && draft.text.length > cur.length) {
      const when = new Date(draft.time).toLocaleString();
      openModal('发现未保存的草稿', `
        <p>本章有一份 ${esc(when)} 自动暂存的草稿（${fmtNum(draft.text.length)} 字），比当前内容更长。</p>`,
        [{ label: '恢复草稿', onClick: (mask, close) => {
          $('#editor').value = draft.text;
          if (draft.title) $('#chapTitle').value = draft.title;
          this.state.dirty = true;
          $('#wordCount').textContent = draft.text.length + ' 字';
          close();
          toast('草稿已恢复，记得保存', 'ok');
        } }]);
    }
  },

  async render(main) {
    if (!App.requireBook()) return;
    const st = this.state;
    st.abort = null;
    main.innerHTML = `
      <h2 class="page-title">✍️ 写作台 <span class="muted">《${esc(App.book()?.name || '')}》</span></h2>
      <div class="writer-layout">
        <div class="writer-col" id="chapCol">
          <button class="btn small" id="btnNewChap" style="width:100%;margin-bottom:8px">＋ 新章节</button>
          <div id="chapList"></div>
        </div>
        <div class="writer-col writer-mid">
          <div class="row" style="margin-bottom:8px">
            <input id="chapTitle" placeholder="章节标题" style="flex:1">
            <button class="btn ghost small" id="btnAiTitle" title="根据正文让 AI 提议 5 个标题">✨ 起标题</button>
            <span class="draft-hint" id="draftHint"></span>
            <span class="muted" id="wordCount">0 字</span>
            <button class="btn ghost small" id="btnFocus" title="专注模式：隐藏侧栏与章节列表，只留稿纸与生成面板">🖋 专注</button>
            <button class="btn ghost small" id="btnReader" title="阅读模式：像读者一样通读全书">📖 阅读</button>
            <button class="btn ghost small" id="btnEdSet" title="编辑器外观：字号/行距/页宽">Aa</button>
            <button class="btn ghost small" id="btnSprint" title="码字冲刺：限时+目标字数">⏱ 冲刺</button>
          </div>
          <textarea id="editor" placeholder="在此编辑章节正文，或使用右侧 AI 生成……"></textarea>
          <div class="row" style="margin-top:8px">
            <button class="btn" id="btnSave">💾 保存章节</button>
            <button class="btn ghost small" id="btnAutoSave" title="开启后每 8 秒改动自动落盘（历史版本照常备份）"></button>
            <button class="btn ghost small" id="btnSummarize" title="生成本章摘要并更新剧情状态机">📋 归档摘要</button>
            <button class="btn ghost small" id="btnValidate" title="AI 审读：OOC/矛盾/重复检查">🔍 防崩文校验</button>
            <button class="btn ghost small" id="btnSensitive">🚫 敏感词</button>
            <button class="btn ghost small" id="btnHistory">🕘 历史版本</button>
            <button class="btn ghost small" id="btnFind" title="查找替换（Ctrl+F 也可）">🔎 查找替换</button>
            <button class="btn ghost small" id="btnFormat" title="整理空行与段首缩进">📐 一键排版</button>
            <button class="btn ghost small" id="btnContinue" title="在光标处让 AI 接着写一段（带全书上下文）">✍ 续写一段</button>
            <button class="btn ghost small" id="btnHumanize" title="本地拟人化：句式波动/自然断句/去AI套话，不改剧情不耗token">🪶 拟人化</button>
          </div>
          <div class="findbar" id="selToolbar" style="display:none">
            <span class="muted" id="selInfo"></span>
            <button class="btn small ghost st-tool" data-t="desc">🖼 描写增强</button>
            <button class="btn small ghost st-tool" data-t="dialog">💬 对话优化</button>
            <button class="btn small ghost st-tool" data-t="emotion">❤️ 情绪渲染</button>
            <button class="btn small ghost st-tool" data-t="tighten">✂️ 收紧节奏</button>
          </div>
          <div class="findbar" id="findBar" style="display:none">
            <input id="findQ" placeholder="查找…">
            <input id="findR" placeholder="替换为…">
            <button class="btn small ghost" id="findNext">下一个</button>
            <button class="btn small ghost" id="findRepl">替换</button>
            <button class="btn small" id="findAll">全部替换</button>
            <span class="muted" id="findCount"></span>
            <button class="btn small ghost" id="findClose">✕</button>
          </div>
        </div>
        <div class="writer-col" id="genPanel"></div>
      </div>`;

    $('#btnNewChap').onclick = () => this.newChapter();
    $('#btnSave').onclick = () => this.saveChapter();
    const updAuto = () => {
      const on = localStorage.getItem('autoSaveOn') === '1';
      $('#btnAutoSave').textContent = on ? '🟢 自动保存:开' : '⚪ 自动保存:关';
    };
    $('#btnAutoSave').onclick = () => {
      const on = localStorage.getItem('autoSaveOn') === '1';
      localStorage.setItem('autoSaveOn', on ? '' : '1');
      updAuto();
      toast(on ? '自动保存已关闭' : '自动保存已开启（每 8 秒改动落盘）', 'ok');
    };
    updAuto();
    $('#btnSummarize').onclick = () => this.summarize();
    $('#btnValidate').onclick = () => this.validate();
    $('#btnSensitive').onclick = () => this.sensitiveCheck();
    $('#btnHistory').onclick = () => this.historyDialog();
    $('#btnFocus').onclick = () => this.toggleFocus();
    $('#btnReader').onclick = () => this.openReader();
    $('#btnEdSet').onclick = () => this.editorSettings();
    $('#btnSprint').onclick = () => this.sprintDialog();
    this.applyEditorPrefs();
    $('#btnAiTitle').onclick = () => this.suggestTitles();
    $('#btnFind').onclick = () => this.toggleFindBar();
    $('#btnFormat').onclick = () => this.formatText();
    $('#btnContinue').onclick = () => this.continueSnippet();
    $('#btnHumanize').onclick = async () => {
      const ed = $('#editor');
      if (!ed.value.trim()) return toast('内容为空', 'warn');
      try {
        const r = await api(`/api/books/${encodeURIComponent(App.currentBook)}/humanize`,
          { method: 'POST', body: { text: ed.value } });
        this.state.srcText = ed.value;
        this.state.genText = r.text;
        this.state.sel = null;
        $('#genMode').value = 'polish';
        this.compareDialog();   // 复用对比视图：确认后才替换
      } catch (e) { toast(e.message, 'err'); }
    };
    $all('.st-tool').forEach(b => b.onclick = () => this.snippetTool(b.dataset.t, b.textContent.trim()));
    const updSel = () => {
      const ed = $('#editor');
      if (!ed) return;
      const len = ed.selectionEnd - ed.selectionStart;
      const bar = $('#selToolbar');
      if (len >= 10) {
        bar.style.display = '';
        $('#selInfo').textContent = `已选 ${len} 字 →`;
      } else {
        bar.style.display = 'none';
      }
    };
    $('#editor').addEventListener('mouseup', updSel);
    $('#editor').addEventListener('keyup', updSel);
    $('#findClose').onclick = () => this.toggleFindBar(false);
    $('#findNext').onclick = () => this.findNext();
    $('#findRepl').onclick = () => this.replaceOne();
    $('#findAll').onclick = () => this.replaceAll();
    $('#findQ').addEventListener('input', () => this.updateFindCount());
    $('#findQ').addEventListener('keydown', e => { if (e.key === 'Enter') this.findNext(); });
    $('#editor').addEventListener('input', () => {
      st.dirty = true;
      $('#wordCount').textContent = $('#editor').value.length + ' 字';
    });
    // 二批R2修复：改标题此前不置 dirty，切章时标题改动会静默丢失
    $('#chapTitle').addEventListener('input', () => { st.dirty = true; });
    clearInterval(st.draftTimer);
    st.draftTimer = setInterval(() => {
      if (!document.body.contains($('#editor'))) { clearInterval(st.draftTimer); return; }
      this.saveDraft();
    }, 8000);

    this.renderGenPanel();
    await this.loadChapters();
  },

  /* ---------------- v20：码字冲刺 ---------------- */

  sprint: null,

  sprintDialog() {
    if (this.sprint) return toast('冲刺进行中', 'warn');
    let hist = [];
    try { hist = JSON.parse(localStorage.getItem(`sprints:${App.currentBook}`) || '[]'); } catch (_) {}
    openModal('⏱ 码字冲刺', `
      <div class="row">
        <div style="flex:1"><label class="f">时长（分钟）</label>
          <select id="spMin"><option>15</option><option selected>25</option><option>45</option><option>60</option></select></div>
        <div style="flex:1"><label class="f">目标字数</label>
          <select id="spGoal"><option>300</option><option selected>800</option><option>1500</option><option>3000</option></select></div>
      </div>
      <label class="f"><input type="checkbox" id="spFocus" checked style="width:auto"> 同时进入专注模式</label>
      ${hist.length ? `<hr class="sep"><p class="muted">最近冲刺：${hist.slice(0, 5).map(h =>
        `${h.min}分钟 ${h.words}字${h.hit ? '✅' : ''}`).join(' · ')}</p>` : ''}`,
      [{ label: '开始冲刺', onClick: (m, close) => {
        const min = Number($('#spMin', m).value);
        const goal = Number($('#spGoal', m).value);
        const focus = $('#spFocus', m).checked;
        close();
        this.startSprint(min, goal, focus);
      } }]);
  },

  startSprint(min, goal, focus) {
    const ed = $('#editor');
    if (focus && !$('#app').classList.contains('focus')) this.toggleFocus();
    const bar = document.createElement('div');
    bar.className = 'sprint-bar';
    bar.innerHTML = `
      <span class="sp-time" id="spTime"></span>
      <span id="spWords">0 / ${goal} 字</span>
      <div class="bar"><div id="spBar" style="width:0%"></div></div>
      <button class="btn small ghost" id="spStop">结束</button>`;
    document.body.appendChild(bar);
    const startLen = ed.value.length;
    const endAt = Date.now() + min * 60000;
    const sp = this.sprint = { min, goal, startLen, timer: null, bar };

    const finish = manual => {
      clearInterval(sp.timer);
      bar.remove();
      this.sprint = null;
      const words = Math.max(0, $('#editor') ? $('#editor').value.length - startLen : 0);
      const hit = words >= goal;
      let hist = [];
      try { hist = JSON.parse(localStorage.getItem(`sprints:${App.currentBook}`) || '[]'); } catch (_) {}
      hist.unshift({ min, goal, words, hit, at: new Date().toLocaleString('zh') });
      localStorage.setItem(`sprints:${App.currentBook}`, JSON.stringify(hist.slice(0, 20)));
      openModal(hit ? '🎉 冲刺达成！' : '⏱ 冲刺结束', `
        <p style="font-size:18px;margin-bottom:8px">本次写了 <b class="${hit ? 'badge-ok' : 'badge-warn'}">${fmtNum(words)}</b> 字
        （目标 ${fmtNum(goal)}，达成率 ${Math.round(words / goal * 100)}%）</p>
        <p class="muted">${manual ? '手动结束' : `${min} 分钟计时结束`} · 记得保存章节（Ctrl+S）</p>`);
    };

    const tick = () => {
      const left = endAt - Date.now();
      if (!document.body.contains(bar)) { clearInterval(sp.timer); this.sprint = null; return; }
      if (left <= 0) return finish(false);
      const mm = String(Math.floor(left / 60000)).padStart(2, '0');
      const ss = String(Math.floor(left % 60000 / 1000)).padStart(2, '0');
      $('#spTime').textContent = `${mm}:${ss}`;
      const cur = $('#editor') ? $('#editor').value.length : startLen;
      const words = Math.max(0, cur - startLen);
      $('#spWords').textContent = `${words} / ${goal} 字`;
      const pct = Math.min(100, Math.round(words / goal * 100));
      $('#spBar').style.width = pct + '%';
      bar.classList.toggle('done', words >= goal);
    };
    sp.timer = setInterval(tick, 500);
    tick();
    $('#spStop').onclick = () => finish(true);
    toast(`冲刺开始：${min} 分钟 · 目标 ${goal} 字`, 'ok');
  },

  /* 迭代二：接续去重 —— 生成文本若以已写结尾的片段开头（模型复读），剥掉重叠部分 */
  stripOverlap(prevTail, gen) {
    const tail = (prevTail || '').slice(-80).trim();
    gen = gen || '';
    for (let n = Math.min(tail.length, 60); n >= 8; n--) {
      const suffix = tail.slice(-n);
      const idx = gen.indexOf(suffix);
      if (idx >= 0 && idx < 20) return gen.slice(idx + suffix.length).replace(/^[，。！？\s]+/, '');
    }
    return gen;
  },

  /* ---------------- v17：选中快捷工具 / 光标续写 ---------------- */

  snippetTool(tool, label) {
    const st = this.state;
    if (st.abort) return toast('正在生成中', 'warn');
    const ed = $('#editor');
    const start = ed.selectionStart, end = ed.selectionEnd;
    if (end - start < 10) return toast('请先选中至少 10 个字', 'warn');
    st.sel = { start, end };
    st.srcText = ed.value.slice(start, end);
    st.genText = '';
    const out = $('#genOut');
    out.style.display = '';
    out.textContent = '';
    $('#genApplyRow').style.display = 'none';
    $('#genStatus').innerHTML = `${esc(label)} <span class="stream-dot">●</span>`;
    st.abort = apiStream('/api/generate', {
      mode: 'snippet_tool', book_id: App.currentBook,
      params: { tool, text: st.srcText },
    }, {
      onDelta: t => { st.genText += t; out.textContent = st.genText; out.scrollTop = out.scrollHeight; },
      onDone: () => {
        st.abort = null;
        $('#genStatus').textContent = `${label} 完成 · ${st.genText.length} 字（右侧可对比/采用替换选区）`;
        $('#genApplyRow').style.display = '';
        $('#btnCompare').style.display = '';
        $('#btnSaveOutline').style.display = 'none';
        $('#genMode').value = 'polish';  // 让"采用"走选区替换逻辑
      },
      onError: m => { st.abort = null; $('#genStatus').textContent = '出错'; toast(m, 'err', 7000); },
    });
  },

  continueSnippet() {
    const st = this.state;
    if (st.abort) return toast('正在生成中', 'warn');
    const ed = $('#editor');
    const pos = ed.selectionEnd || ed.value.length;
    const before = ed.value.slice(0, pos);
    if (before.trim().length < 30) return toast('先写一点开头（至少30字），AI 才知道接什么', 'warn');
    const num = st.currentNum || Number($('#genNum').value) || 1;
    const out = $('#genOut');
    out.style.display = '';
    out.textContent = '';
    $('#genStatus').innerHTML = '✍ 续写中 <span class="stream-dot">●</span>';
    let buf = '';
    st.abort = apiStream('/api/generate', {
      mode: 'continue_snippet', book_id: App.currentBook,
      params: { num, before, length: 500 },
    }, {
      onDelta: t => { buf += t; out.textContent = buf; out.scrollTop = out.scrollHeight; },
      onDone: () => {
        st.abort = null;
        buf = this.stripOverlap(before, buf);   // 迭代二：防复读
        ed.value = ed.value.slice(0, pos) + buf + ed.value.slice(pos);
        ed.focus();
        ed.setSelectionRange(pos, pos + buf.length);
        st.dirty = true;
        $('#wordCount').textContent = ed.value.length + ' 字';
        $('#genStatus').textContent = `已在光标处插入 ${buf.length} 字（已选中，不满意可直接删）`;
        out.style.display = 'none';
      },
      onError: m => { st.abort = null; $('#genStatus').textContent = '出错'; toast(m, 'err', 7000); },
    });
  },

  /* ---------------- v9：阅读模式 / 编辑器外观 ---------------- */

  applyEditorPrefs() {
    const ed = $('#editor');
    if (!ed) return;
    let prefs = {};
    try { prefs = JSON.parse(localStorage.getItem('editorPrefs') || '{}'); } catch (_) {}
    if (prefs.fontSize) ed.style.fontSize = prefs.fontSize + 'px';
    if (prefs.lineHeight) ed.style.lineHeight = prefs.lineHeight;
    if (prefs.maxWidth) {
      ed.style.maxWidth = prefs.maxWidth + 'px';
      ed.style.margin = '0 auto';
      ed.style.width = '100%';
    }
  },

  editorSettings() {
    let prefs = {};
    try { prefs = JSON.parse(localStorage.getItem('editorPrefs') || '{}'); } catch (_) {}
    openModal('Aa 编辑器外观', `
      <label class="f">字号（px）</label>
      <input id="edFs" type="number" min="12" max="26" value="${prefs.fontSize || 15.5}">
      <label class="f">行距（倍）</label>
      <input id="edLh" type="number" step="0.1" min="1.4" max="3" value="${prefs.lineHeight || 2.0}">
      <label class="f">稿纸最大宽度（px，0=铺满）</label>
      <input id="edMw" type="number" step="50" min="0" value="${prefs.maxWidth || 0}">`,
      [{ label: '恢复默认', cls: 'ghost', onClick: (m, close) => {
        localStorage.removeItem('editorPrefs');
        const ed = $('#editor');
        ed.style.fontSize = ed.style.lineHeight = ed.style.maxWidth = ed.style.margin = ed.style.width = '';
        close();
        toast('已恢复默认外观', 'ok');
      } },
      { label: '应用', onClick: (m, close) => {
        const p = {
          fontSize: Number($('#edFs', m).value) || 15.5,
          lineHeight: Number($('#edLh', m).value) || 2.0,
          maxWidth: Number($('#edMw', m).value) || 0,
        };
        localStorage.setItem('editorPrefs', JSON.stringify(p));
        this.applyEditorPrefs();
        close();
        toast('外观已应用（长期记忆）', 'ok');
      } }]);
  },

  async openReader(num) {
    const st = this.state;
    if (!st.chapters.length) return toast('本书还没有章节', 'warn');
    num = num ?? (st.currentNum || st.chapters[0].num);
    if (!st.chapters.find(c => c.num === num)) num = st.chapters[0].num;
    let data;
    try {
      data = await api(`/api/books/${encodeURIComponent(App.currentBook)}/chapters/${num}`);
    } catch (e) { return toast(e.message, 'err'); }
    $('.reader-mask')?.remove();
    const idx = st.chapters.findIndex(c => c.num === num);
    const mask = document.createElement('div');
    mask.className = 'reader-mask';
    mask.innerHTML = `
      <div class="reader-top">
        <button class="btn ghost small" id="rdExit">✕ 退出</button>
        <button class="btn ghost small" id="rdPrev" ${idx <= 0 ? 'disabled' : ''}>← 上一章</button>
        <select id="rdSel">${st.chapters.map(c =>
          `<option value="${c.num}" ${c.num === num ? 'selected' : ''}>第${c.num}章 ${esc((c.title || '').replace(/^第\d+章\s*/, ''))}</option>`).join('')}</select>
        <button class="btn ghost small" id="rdNext" ${idx >= st.chapters.length - 1 ? 'disabled' : ''}>下一章 →</button>
        <span class="muted">${fmtNum((data.chapter.text || '').length)} 字</span>
      </div>
      <div class="reader-inner">
        <h1>${esc(data.chapter.title || `第${num}章`)}</h1>
        <div class="reader-body">${esc(data.chapter.text || '')}</div>
      </div>`;
    document.body.appendChild(mask);
    $('#rdExit', mask).onclick = () => mask.remove();
    $('#rdPrev', mask).onclick = () => this.openReader(st.chapters[idx - 1].num);
    $('#rdNext', mask).onclick = () => this.openReader(st.chapters[idx + 1].num);
    $('#rdSel', mask).onchange = e => this.openReader(Number(e.target.value));
    const onKey = e => {
      if (!document.body.contains(mask)) { document.removeEventListener('keydown', onKey); return; }
      if (e.key === 'Escape') mask.remove();
      if (e.key === 'ArrowLeft' && idx > 0) this.openReader(st.chapters[idx - 1].num);
      if (e.key === 'ArrowRight' && idx < st.chapters.length - 1) this.openReader(st.chapters[idx + 1].num);
    };
    document.addEventListener('keydown', onKey);
  },

  /* ---------------- v8：人物速查 / 起名助手 ---------------- */

  async charQuickView() {
    try {
      const r = await api(`/api/books/${encodeURIComponent(App.currentBook)}/materials/characters`);
      if (!r.items.length) return toast('人物库为空，先到素材库添加人设', 'warn');
      const mask = openModal(`👥 人物速查（${r.items.length}）`, r.items.map(m => `
        <details style="margin-bottom:8px">
          <summary><b>${esc(m.title)}</b> <span class="muted">${fmtNum(m.words)} 字 ${m.tags.map(t => `<span class="tag">${esc(t)}</span>`).join('')}</span></summary>
          <pre class="code" style="margin-top:6px">${esc(m.text)}</pre>
        </details>`).join(''));
      $('.modal', mask).classList.add('wide');
    } catch (e) { toast(e.message, 'err'); }
  },

  namingDialog() {
    const mask = openModal('🎲 AI 起名助手', `
      <div class="row">
        <select id="nmType" style="width:130px">
          ${['人名', '地名', '功法/技能名', '组织/势力名', '物品/法宝名', '书名'].map(t => `<option>${t}</option>`).join('')}
        </select>
        <input id="nmReq" placeholder="要求（可空）：如 冷峻反派、上古气息、双字名…" style="flex:1">
        <button class="btn" id="nmGo">生成</button>
      </div>
      <div id="nmOut" class="gen-output" style="display:none"></div>
      <p class="muted" style="margin-top:8px">点击结果行可复制名字；满意的名字记得加进「专有名词表」保持全书统一。</p>`);
    $('#nmGo', mask).onclick = () => {
      const out = $('#nmOut', mask);
      out.style.display = '';
      out.textContent = '';
      let buf = '';
      $('#nmGo', mask).disabled = true;
      apiStream('/api/generate', {
        mode: 'naming', book_id: App.currentBook,
        params: { ntype: $('#nmType', mask).value, req: $('#nmReq', mask).value.trim() },
      }, {
        onDelta: t => { buf += t; out.textContent = buf; },
        onDone: () => {
          $('#nmGo', mask).disabled = false;
          out.innerHTML = buf.split('\n').map(l => l.trim()).filter(Boolean).map(l => `
            <div class="search-hit nm-line" data-name="${esc(l.split(/[——\-：:]/)[0].trim())}">${esc(l)}</div>`).join('');
          $all('.nm-line', out).forEach(el => el.onclick = () => copyText(el.dataset.name));
        },
        onError: m => { $('#nmGo', mask).disabled = false; toast(m, 'err', 6000); },
      });
    };
  },

  /* ---------------- v6：查找替换 / 一键排版 ---------------- */

  toggleFindBar(force) {
    const bar = $('#findBar');
    const show = force !== undefined ? force : bar.style.display === 'none';
    bar.style.display = show ? '' : 'none';
    if (show) $('#findQ').focus();
  },

  updateFindCount() {
    const q = $('#findQ').value;
    const n = q ? $('#editor').value.split(q).length - 1 : 0;
    $('#findCount').textContent = q ? `${n} 处` : '';
    return n;
  },

  findNext() {
    const q = $('#findQ').value;
    if (!q) return;
    const ed = $('#editor');
    const from = ed.selectionEnd || 0;
    let pos = ed.value.indexOf(q, from);
    if (pos < 0) pos = ed.value.indexOf(q);  // 回绕
    if (pos < 0) return toast('未找到', 'warn');
    ed.focus();
    ed.setSelectionRange(pos, pos + q.length);
    this.updateFindCount();
  },

  replaceOne() {
    const q = $('#findQ').value, r = $('#findR').value;
    if (!q) return;
    const ed = $('#editor');
    const selected = ed.value.slice(ed.selectionStart, ed.selectionEnd);
    if (selected !== q) return this.findNext();
    const start = ed.selectionStart;
    ed.value = ed.value.slice(0, start) + r + ed.value.slice(ed.selectionEnd);
    ed.setSelectionRange(start, start + r.length);
    this.state.dirty = true;
    $('#wordCount').textContent = ed.value.length + ' 字';
    this.findNext();
  },

  replaceAll() {
    const q = $('#findQ').value, r = $('#findR').value;
    if (!q) return;
    const ed = $('#editor');
    const n = ed.value.split(q).length - 1;
    if (!n) return toast('未找到', 'warn');
    ed.value = ed.value.split(q).join(r);
    this.state.dirty = true;
    $('#wordCount').textContent = ed.value.length + ' 字';
    this.updateFindCount();
    toast(`已替换 ${n} 处`, 'ok');
  },

  formatText() {
    const ed = $('#editor');
    if (!ed.value.trim()) return toast('内容为空', 'warn');
    openModal('一键排版', `
      <p class="muted">整理规则：去除行尾空格、连续 3+ 空行压缩为 1 个空行。</p>
      <label class="f"><input type="checkbox" id="fmtIndent" checked style="width:auto"> 段首统一为两个全角空格</label>
      <label class="f"><input type="checkbox" id="fmtBlank" checked style="width:auto"> 段落之间保留一个空行（网文风）</label>`,
      [{ label: '执行排版', onClick: (mask, close) => {
        const indent = $('#fmtIndent', mask).checked;
        const blank = $('#fmtBlank', mask).checked;
        let paras = ed.value.split(/\n/).map(l => l.replace(/\s+$/, ''))
          .join('\n').split(/\n{2,}|\n/).map(s => s.trim()).filter(Boolean);
        let text = paras.map(s => {
          s = s.replace(/^[\s　]+/, '');
          return indent ? '　　' + s : s;
        }).join(blank ? '\n\n' : '\n');
        ed.value = text;
        this.state.dirty = true;
        $('#wordCount').textContent = text.length + ' 字';
        close();
        toast('排版完成，记得保存', 'ok');
      } }]);
  },

  suggestTitles() {
    const text = $('#editor').value;
    if (text.trim().length < 100) return toast('正文太短（至少100字）', 'warn');
    toast('AI 正在构思标题……');
    let buf = '';
    apiStream('/api/generate', { mode: 'title', book_id: App.currentBook, params: { text } }, {
      onDelta: t => { buf += t; },
      onDone: () => {
        const titles = buf.split('\n').map(s => s.replace(/^[\d\.、\-\s《]+|[》\s]+$/g, '').trim())
          .filter(s => s && s.length <= 20).slice(0, 5);
        if (!titles.length) return toast('未能解析出标题', 'err');
        openModal('选一个标题', titles.map(t => `
          <button class="btn ghost title-pick" style="display:block;width:100%;text-align:left;margin-bottom:8px">${esc(t)}</button>`).join(''));
        $all('.title-pick').forEach(b => b.onclick = () => {
          const num = this.state.currentNum || Number($('#genNum').value) || 1;
          $('#chapTitle').value = `第${num}章 ${b.textContent.trim()}`;
          this.state.dirty = true;
          $('.modal-mask')?.remove();
          toast('已填入标题，记得保存', 'ok');
        });
      },
      onError: m => toast(m, 'err', 6000),
    });
  },

  toggleFocus() {
    const app = $('#app');
    const on = !app.classList.contains('focus');
    app.classList.toggle('focus', on);
    let exit = $('#focusExit');
    if (on && !exit) {
      exit = document.createElement('button');
      exit.id = 'focusExit';
      exit.className = 'btn ghost small focus-exit';
      exit.textContent = '⬅ 退出专注';
      exit.onclick = () => this.toggleFocus();
      document.body.appendChild(exit);
    } else if (!on && exit) {
      exit.remove();
    }
    $('#editor')?.focus();
  },

  async loadChapters() {
    const st = this.state;
    try {
      const data = await api(`/api/books/${encodeURIComponent(App.currentBook)}/chapters`);
      st.chapters = data.chapters;
    } catch (e) { st.chapters = []; }
    const list = $('#chapList');
    if (!list) return;   // R4：await 期间页面可能已切走
    list.innerHTML = st.chapters.length
      ? st.chapters.map(c => `
        <div class="chapter-item ${c.num === st.currentNum ? 'active' : ''}" data-num="${c.num}">
          <span class="ch-title">第${c.num}章 ${esc((c.title || '').replace(/^第\d+章\s*/, '')).slice(0, 8)}</span>
          <span class="w">${fmtNum(c.words)}</span>
          <span class="ch-ops">
            <span class="ch-op ch-rename" title="重命名">✎</span>
            <span class="ch-op ch-del" title="删除本章">🗑</span>
          </span>
        </div>`).join('')
      : '<div class="muted" style="padding:8px">暂无章节</div>';
    $all('.chapter-item', list).forEach(el => {
      const num = Number(el.dataset.num);
      el.onclick = e => {
        if (e.target.closest('.ch-op')) return;
        this.openChapter(num);
      };
      // 三批R1：列表内直达重命名/删除
      $('.ch-rename', el).onclick = () => this.renameChapter(num);
      $('.ch-del', el).onclick = () => this.deleteChapterConfirm(num);
    });
    if (st.currentNum === null && st.chapters.length) {
      // 三批R1：优先回到上次编辑的章节
      const remembered = Number(localStorage.getItem(`lastChap:${App.currentBook}`)) || 0;
      const target = st.chapters.find(c => c.num === remembered)
        ? remembered : st.chapters[st.chapters.length - 1].num;
      this.openChapter(target);
    }
  },

  async renameChapter(num) {
    const ch = this.state.chapters.find(c => c.num === num);
    openModal(`重命名 第${num}章`, `
      <label class="f">章节标题</label>
      <input id="rnTitle" value="${esc(ch?.title || '')}">`,
      [{ label: '保存', onClick: async (m, close) => {
        const title = $('#rnTitle', m).value.trim();
        if (!title) return toast('标题不能为空', 'warn');
        try {
          const data = await api(`/api/books/${encodeURIComponent(App.currentBook)}/chapters/${num}`);
          await api(`/api/books/${encodeURIComponent(App.currentBook)}/chapters/${num}`, {
            method: 'PUT', body: { title, text: data.chapter.text } });
          close();
          if (this.state.currentNum === num) $('#chapTitle').value = title;
          toast('已重命名', 'ok');
          await this.loadChapters();
        } catch (e) { toast(e.message, 'err'); }
      } }]);
  },

  deleteChapterConfirm(num) {
    openModal(`删除 第${num}章？`, `
      <p>本章将从索引移除。<span class="muted">正文自动备份到历史版本目录，可手动找回。</span></p>`,
      [{ label: '删除', cls: 'danger', onClick: async (m, close) => {
        try {
          await api(`/api/books/${encodeURIComponent(App.currentBook)}/chapters/${num}`, { method: 'DELETE' });
          close();
          if (this.state.currentNum === num) {
            this.state.currentNum = null;
            $('#editor').value = '';
            $('#chapTitle').value = '';
            $('#wordCount').textContent = '0 字';
            this.state.dirty = false;
          }
          toast(`第${num}章已删除（历史版本保留）`, 'ok');
          await this.loadChapters();
        } catch (e) { toast(e.message, 'err'); }
      } }]);
  },

  async openChapter(num) {
    const st = this.state;
    if (st.dirty && !confirm('当前编辑内容未保存，切换章节将丢失，继续？')) return;
    try {
      const data = await api(`/api/books/${encodeURIComponent(App.currentBook)}/chapters/${num}`);
      st.currentNum = num;
      st.dirty = false;
      $('#chapTitle').value = data.chapter.title || '';
      $('#editor').value = data.chapter.text || '';
      $('#wordCount').textContent = (data.chapter.text || '').length + ' 字';
      const numInput = $('#genNum');
      if (numInput) numInput.value = num;
      // 三批R1：位置记忆 —— 记住本书最后编辑章节，恢复上次光标位置
      localStorage.setItem(`lastChap:${App.currentBook}`, String(num));
      const cur = Number(localStorage.getItem(`cursor:${App.currentBook}:${num}`)) || 0;
      if (cur > 0) {
        const ed = $('#editor');
        const pos = Math.min(cur, ed.value.length);
        setTimeout(() => { ed.focus(); ed.setSelectionRange(pos, pos);
                           ed.scrollTop = Math.max(0, (pos / Math.max(1, ed.value.length)) * ed.scrollHeight - 150); }, 60);
      }
      this.tryRestoreDraft(data.chapter.updated);
      await this.loadChapters();
    } catch (e) { toast(e.message, 'err'); }
  },

  newChapter() {
    const st = this.state;
    if (st.dirty && !confirm('当前编辑内容未保存，继续？')) return;
    const next = st.chapters.length ? Math.max(...st.chapters.map(c => c.num)) + 1 : 1;
    st.currentNum = next;
    st.dirty = false;
    $('#chapTitle').value = `第${next}章`;
    $('#editor').value = '';
    $('#wordCount').textContent = '0 字';
    const numInput = $('#genNum');
    if (numInput) numInput.value = next;
    toast(`已就绪：第 ${next} 章（保存后入库）`, 'ok');
  },

  async saveChapter(silent = false) {
    const st = this.state;
    const text = $('#editor').value;
    if (!text.trim()) return silent ? undefined : toast('章节内容为空', 'warn');
    if (st.currentNum === null) st.currentNum = st.chapters.length ? Math.max(...st.chapters.map(c => c.num)) + 1 : 1;
    try {
      await api(`/api/books/${encodeURIComponent(App.currentBook)}/chapters/${st.currentNum}`, {
        method: 'PUT',
        body: { title: $('#chapTitle').value.trim(), text },
      });
      st.dirty = false;
      localStorage.removeItem(this.draftKey());
      const hint = $('#draftHint');
      if (silent) {
        if (hint) hint.textContent = '✓ 已自动保存 ' + new Date().toLocaleTimeString();
      } else {
        if (hint) hint.textContent = '';
        toast(`第 ${st.currentNum} 章已保存（旧版本自动备份）`, 'ok');
      }
      await this.loadChapters();
    } catch (e) { if (!silent) toast(e.message, 'err'); }
  },

  async summarize() {
    if (this.state.currentNum === null) return toast('请先打开或保存一个章节', 'warn');
    toast('正在生成摘要并更新剧情状态……');
    try {
      const r = await api(`/api/books/${encodeURIComponent(App.currentBook)}/chapters/${this.state.currentNum}/summarize`, { method: 'POST' });
      openModal(`第 ${this.state.currentNum} 章摘要已归档`, `<pre class="code">${esc(JSON.stringify(r.summary, null, 2))}</pre>
        <p class="muted">人物状态 / 伏笔 / 时间线 / 名词表已自动更新，可在「资料理解」页查看</p>`);
    } catch (e) { toast(e.message, 'err', 6000); }
  },

  async validate() {
    const text = $('#editor').value;
    if (!text.trim()) return toast('编辑器内容为空', 'warn');
    toast('AI 审读中，请稍候……');
    try {
      const r = await api(`/api/books/${encodeURIComponent(App.currentBook)}/validate`, { method: 'POST', body: { text } });
      if (r.pass && !r.issues.length) {
        openModal('✅ 校验通过', '<p>未发现 OOC、剧情矛盾、设定冲突或重复桥段问题。</p>');
      } else {
        openModal('⚠️ 发现问题', r.issues.map(i => `
          <div class="card" style="margin-bottom:8px">
            <b class="${i.severity === '高' ? 'badge-err' : i.severity === '中' ? 'badge-warn' : 'muted'}">[${esc(i.severity)}] ${esc(i.type)}</b>
            <p>${esc(i.desc)}</p>
            <p class="muted">建议：${esc(i.suggestion || '—')}</p>
          </div>`).join('') || `<p class="muted">${esc(r.note || '')}</p>`);
      }
    } catch (e) { toast(e.message, 'err', 6000); }
  },

  async sensitiveCheck() {
    const text = $('#editor').value;
    if (!text.trim()) return toast('编辑器内容为空', 'warn');
    try {
      const r = await api(`/api/books/${encodeURIComponent(App.currentBook)}/sensitive`, { method: 'POST', body: { text, filter: true } });
      if (!r.hits.length) return toast('未命中敏感词（词表可在配置中心维护）', 'ok');
      openModal('敏感词命中', `
        <p>${r.hits.map(h => `<span class="tag">${esc(h.word)} ×${h.count} → ${esc(h.repl || '*')}</span>`).join('')}</p>
        <p class="muted" style="margin-top:6px">在配置中心词表写「词=替换词」可自定义离线改写；只写词则替换为 *</p>`,
        [{ label: '一键离线改写', onClick: (mask, close) => {
          $('#editor').value = r.filtered;
          this.state.dirty = true;
          $('#wordCount').textContent = r.filtered.length + ' 字';
          close();
          toast('已替换，请记得保存', 'ok');
        } }]);
    } catch (e) { toast(e.message, 'err'); }
  },

  async historyDialog() {
    if (this.state.currentNum === null) return toast('请先打开一个章节', 'warn');
    const num = this.state.currentNum;
    try {
      const r = await api(`/api/books/${encodeURIComponent(App.currentBook)}/chapters/${num}/history`);
      if (!r.versions.length) return toast('本章暂无历史版本（每次保存前自动备份）', 'warn');
      openModal(`第 ${num} 章历史版本`, r.versions.map(v => `
        <div class="row" style="margin-bottom:6px">
          <span style="flex:1">${esc(v)}</span>
          <button class="btn small ghost act-view" data-v="${esc(v)}">查看/恢复</button>
        </div>`).join(''));
      $all('.act-view').forEach(b => b.onclick = async () => {
        const r2 = await api(`/api/books/${encodeURIComponent(App.currentBook)}/chapters/${num}/history/${encodeURIComponent(b.dataset.v)}`);
        openModal(`版本 ${b.dataset.v}`, `<pre class="code" style="max-height:400px">${esc(r2.text)}</pre>`,
          [{ label: '恢复到编辑器', onClick: (mask, close) => {
            $('#editor').value = r2.text;
            this.state.dirty = true;
            close();
            toast('已载入编辑器，保存后生效', 'ok');
          } }]);
      });
    } catch (e) { toast(e.message, 'err'); }
  },

  /* ---------------- AI 生成面板 ---------------- */

  renderGenPanel() {
    const panel = $('#genPanel');
    const tplOpts = ['<option value="">（默认写作提示词）</option>']
      .concat(App.templates.map(t => `<option value="${esc(t.id)}">${esc(t.name)}</option>`)).join('');
    panel.innerHTML = `
      <h3>🤖 AI 生成</h3>
      <label class="f">模式</label>
      <select id="genMode">
        <option value="chapter">✍️ 续写章节（读全部资料）</option>
        <option value="full_outline">📖 生成全书大纲</option>
        <option value="volume_outline">📑 生成分卷细纲</option>
        <option value="polish">✨ 润色（选中片段或全文）</option>
        <option value="expand">➕ 扩写（选中片段或全文）</option>
        <option value="shrink">➖ 缩写（选中片段或全文）</option>
        <option value="rewrite">🔁 改写（选中片段或全文）</option>
      </select>
      <div id="genChapterFields">
        <label class="f">章节号</label>
        <input id="genNum" type="number" min="1" value="1">
        <label class="f">章节标题（可留空自动）</label>
        <input id="genTitle" placeholder="可留空">
        <label class="f">目标字数</label>
        <input id="genWords" type="number" value="3000" step="500">
      </div>
      <label class="f">剧情走向 / 具体要求（可留空）</label>
      <textarea id="genReq" rows="3" placeholder="例如：主角在拍卖会上首次遇到幕后黑手，结尾埋刺杀伏笔"></textarea>
      <label class="f">提示词模板</label>
      <select id="genTpl">${tplOpts}</select>
      <label class="f">模型（热切换，仅本次生效）</label>
      <select id="genProfile"><option value="">（按角色链自动调度）</option></select>
      <div class="row" style="margin-top:10px">
        <button class="btn" id="btnGen" style="flex:1">▶ 开始生成</button>
        <button class="btn danger small" id="btnStop" disabled>停止</button>
      </div>
      <div class="row" style="margin-top:6px">
        <button class="btn ghost small" id="btnOneShot" style="flex:1"
          title="生成 → 自动保存 → 归档摘要 → 章号+1，一键完成整章流程">⚡ 一条龙（生成+保存+归档）</button>
      </div>
      <div class="row" style="margin-top:6px">
        <button class="btn ghost small" id="btnPreviewCtx" title="查看写章节时注入了哪些资料">🔎 预览上下文</button>
        <button class="btn ghost small" id="btnChars" title="快速查看全部人物设定">👥 人物速查</button>
        <button class="btn ghost small" id="btnNaming" title="AI 起人名/地名/功法名">🎲 起名</button>
        <span class="muted" id="genStatus"></span>
      </div>
      <div class="gen-output" id="genOut" style="display:none"></div>
      <div class="row" style="margin-top:8px;display:none" id="genApplyRow">
        <button class="btn small" id="btnApply">⬇ 采用</button>
        <button class="btn ghost small" id="btnCompare">🆚 对比</button>
        <button class="btn ghost small" id="btnAppend">末尾追加</button>
        <button class="btn ghost small" id="btnSaveOutline">存入大纲库</button>
      </div>`;

    // 迭代二：模型热切换下拉（懒加载档案列表）
    api('/api/config').then(r => {
      const sel = $('#genProfile');
      if (!sel) return;
      sel.innerHTML = '<option value="">（按角色链自动调度）</option>'
        + (r.config.api_profiles || []).map(p =>
          `<option value="${esc(p.id)}">📌 ${esc(p.name || p.model)}</option>`).join('');
    }).catch(() => {});

    const upd = () => {
      const mode = $('#genMode').value;
      $('#genChapterFields').style.display = mode === 'chapter' ? '' : 'none';
      const next = this.state.chapters.length ? Math.max(...this.state.chapters.map(c => c.num)) + 1 : 1;
      if (mode === 'chapter' && this.state.currentNum === null) $('#genNum').value = next;
    };
    $('#genMode').onchange = upd;
    upd();

    $('#btnGen').onclick = () => this.generate();
    $('#btnOneShot').onclick = () => this.oneShot();
    $('#btnStop').onclick = () => { this.state.abort?.(); };
    // 三批R3：生成面板参数按书记忆（模板/字数/热切换模型）
    const prefsKey = `genPrefs:${App.currentBook}`;
    try {
      const prefs = JSON.parse(localStorage.getItem(prefsKey) || '{}');
      if (prefs.words) $('#genWords').value = prefs.words;
      if (prefs.tpl && App.templates.find(t => t.id === prefs.tpl)) $('#genTpl').value = prefs.tpl;
      if (prefs.profile) setTimeout(() => {
        const sel = $('#genProfile');
        if (sel && [...sel.options].some(o => o.value === prefs.profile)) sel.value = prefs.profile;
      }, 600);
    } catch (_) {}
    const savePrefs = () => localStorage.setItem(prefsKey, JSON.stringify({
      words: $('#genWords').value, tpl: $('#genTpl').value, profile: $('#genProfile')?.value || '' }));
    ['genWords', 'genTpl', 'genProfile'].forEach(id => {
      const el = $('#' + id);
      if (el) el.addEventListener('change', savePrefs);
    });
    $('#btnPreviewCtx').onclick = () => this.previewContext();
    $('#btnChars').onclick = () => this.charQuickView();
    $('#btnNaming').onclick = () => this.namingDialog();
    $('#btnApply').onclick = () => this.applyGen(false);
    $('#btnCompare').onclick = () => this.compareDialog();
    $('#btnAppend').onclick = () => this.applyGen(true);
    $('#btnSaveOutline').onclick = () => this.saveGenAsOutline();
  },

  /* 文本处理模式：优先取编辑器选中片段，无选中则取全文 */
  pickSourceText() {
    const ed = $('#editor');
    const start = ed.selectionStart, end = ed.selectionEnd;
    if (end - start >= 10) {
      this.state.sel = { start, end };
      return ed.value.slice(start, end);
    }
    this.state.sel = null;
    return ed.value;
  },

  buildGenBody() {
    const mode = $('#genMode').value;
    const tpl = App.templates.find(t => t.id === $('#genTpl').value) || null;
    const req = $('#genReq').value.trim();
    const body = { mode, book_id: App.currentBook, template: tpl, params: {},
                   profile_id: $('#genProfile')?.value || undefined };
    if (mode === 'chapter') {
      body.params = {
        num: Number($('#genNum').value) || 1,
        title: $('#genTitle').value.trim(),
        direction: req,
        target_words: Number($('#genWords').value) || 3000,
      };
    } else if (mode === 'full_outline' || mode === 'volume_outline') {
      body.params = { req };
    } else {
      this.state.srcText = this.pickSourceText();
      body.params = { text: this.state.srcText, req };
    }
    return body;
  },

  generate() {
    const st = this.state;
    if (st.abort) return toast('正在生成中', 'warn');
    const body = this.buildGenBody();
    const isTextMode = ['polish', 'expand', 'shrink', 'rewrite'].includes(body.mode);
    if (isTextMode && !body.params.text.trim()) {
      return toast('编辑器内容为空，无法处理', 'warn');
    }
    if (isTextMode && this.state.sel) {
      toast(`将处理选中的 ${body.params.text.length} 字片段`, 'ok');
    }
    const out = $('#genOut');
    out.style.display = '';
    out.textContent = '';
    $('#genApplyRow').style.display = 'none';
    $('#btnGen').disabled = true;
    $('#btnStop').disabled = false;
    $('#genStatus').textContent = '连接模型中…';
    st.genText = '';

    st.abort = apiStream('/api/generate', body, {
      onStart: evt => { const s = $('#genStatus'); if (s) s.innerHTML = `模型：${esc(evt.profile)} <span class="stream-dot">●</span>`; },
      onDelta: text => {
        // R4：页面已切走 → DOM 销毁，主动中断流，避免每个 delta 抛错+白耗流量
        if (!document.body.contains(out)) { st.abort?.(); st.abort = null; return; }
        st.genText += text;
        out.textContent = st.genText;
        out.scrollTop = out.scrollHeight;
      },
      onDone: evt => {
        st.abort = null;
        if (!document.body.contains(out)) return;   // R4
        $('#btnGen').disabled = false;
        $('#btnStop').disabled = true;
        const u = evt.usage || {};
        $('#genStatus').textContent = `完成 · ${st.genText.length} 字 · 输入${fmtNum(u.input_tokens)}t / 输出${fmtNum(u.output_tokens)}t`;
        $('#genApplyRow').style.display = '';
        $('#btnSaveOutline').style.display = ['full_outline', 'volume_outline'].includes(body.mode) ? '' : 'none';
        $('#btnCompare').style.display = ['polish', 'expand', 'shrink', 'rewrite'].includes(body.mode) ? '' : 'none';
      },
      onError: msg => {
        st.abort = null;
        toast(msg, 'err', 8000);
        if (!document.body.contains(out)) return;   // R4
        $('#btnGen').disabled = false;
        $('#btnStop').disabled = true;
        $('#genStatus').textContent = '出错';
        if (st.genText) $('#genApplyRow').style.display = '';
      },
    });
  },

  /* 三批R3：⚡ 一条龙 —— 生成 → 写入编辑器 → 保存 → 归档摘要 → 章号 +1 */
  oneShot() {
    const st = this.state;
    if (st.abort) return toast('正在生成中', 'warn');
    if ($('#genMode').value !== 'chapter') {
      $('#genMode').value = 'chapter';
      $('#genMode').dispatchEvent(new Event('change'));
    }
    const body = this.buildGenBody();
    const num = body.params.num;
    const out = $('#genOut');
    out.style.display = '';
    out.textContent = '';
    $('#btnGen').disabled = true;
    $('#btnOneShot').disabled = true;
    $('#btnStop').disabled = false;
    $('#genStatus').innerHTML = `⚡ 一条龙：生成第 ${num} 章 <span class="stream-dot">●</span>`;
    st.genText = '';
    st.abort = apiStream('/api/generate', body, {
      onDelta: t => {
        if (!document.body.contains(out)) { st.abort?.(); st.abort = null; return; }
        st.genText += t;
        out.textContent = st.genText;
        out.scrollTop = out.scrollHeight;
      },
      onDone: async () => {
        st.abort = null;
        if (!document.body.contains(out)) return;
        try {
          let text = st.genText.replace(/^\s*(第\s*\d+\s*章[^\n]{0,30})\n+/, '');
          if (!text.trim()) throw new Error('生成内容为空');
          $('#genStatus').textContent = `⚡ 保存第 ${num} 章…`;
          const t = $('#genTitle').value.trim();
          await api(`/api/books/${encodeURIComponent(App.currentBook)}/chapters/${num}`, {
            method: 'PUT', body: { title: t ? `第${num}章 ${t}` : `第${num}章`, text } });
          $('#genStatus').textContent = '⚡ 归档摘要中（更新剧情状态机）…';
          try {
            await api(`/api/books/${encodeURIComponent(App.currentBook)}/chapters/${num}/summarize`, { method: 'POST' });
          } catch (e) { toast('章节已保存，摘要失败：' + e.message, 'warn', 6000); }
          st.currentNum = num;
          st.dirty = false;
          $('#chapTitle').value = t ? `第${num}章 ${t}` : `第${num}章`;
          $('#editor').value = text;
          $('#wordCount').textContent = text.length + ' 字';
          $('#genNum').value = num + 1;
          $('#genTitle').value = '';
          $('#genReq').value = '';
          await this.loadChapters();
          $('#genStatus').textContent = `✅ 第 ${num} 章完成（${fmtNum(text.length)} 字）· 已就位第 ${num + 1} 章`;
          out.style.display = 'none';
          toast(`⚡ 第 ${num} 章一条龙完成，可直接再点继续写第 ${num + 1} 章`, 'ok', 6000);
        } catch (e) {
          $('#genStatus').textContent = '一条龙中断';
          toast(e.message, 'err', 7000);
        } finally {
          $('#btnGen').disabled = false;
          $('#btnOneShot').disabled = false;
          $('#btnStop').disabled = true;
        }
      },
      onError: msg => {
        st.abort = null;
        toast(msg, 'err', 8000);
        if (!document.body.contains(out)) return;
        $('#btnGen').disabled = false;
        $('#btnOneShot').disabled = false;
        $('#btnStop').disabled = true;
        $('#genStatus').textContent = '出错';
      },
    });
  },

  applyGen(append) {
    const st = this.state;
    if (!st.genText) return;
    const mode = $('#genMode').value;
    const isTextMode = ['polish', 'expand', 'shrink', 'rewrite'].includes(mode);
    const ed = $('#editor');
    if (append) {
      const base = ed.value.replace(/\s+$/, '');
      ed.value = base + '\n\n' + this.stripOverlap(base, st.genText);   // 迭代二：防复读
    } else if (isTextMode && st.sel) {
      // 二批R2修复：采用前若用户已改动编辑器，旧选区坐标会错位——
      // 先校验坐标处仍是原文；不是则全文定位原文唯一出现处；再不行给出提示不误伤
      const cur = ed.value.slice(st.sel.start, st.sel.end);
      if (cur === st.srcText) {
        ed.value = ed.value.slice(0, st.sel.start) + st.genText + ed.value.slice(st.sel.end);
        toast('已替换选中片段', 'ok');
      } else {
        const idx = ed.value.indexOf(st.srcText);
        const last = ed.value.lastIndexOf(st.srcText);
        if (idx >= 0 && idx === last) {
          ed.value = ed.value.slice(0, idx) + st.genText + ed.value.slice(idx + st.srcText.length);
          toast('原选区已移位，已按原文定位替换', 'ok');
        } else {
          return toast('编辑器内容已变化，无法定位原片段——请重新选中后再处理', 'warn', 6000);
        }
      }
      st.sel = null;   // 二批R2：防连点"采用"重复替换
    } else {
      let text = st.genText;
      if (mode === 'chapter') {
        // 模型偶尔会在开头重复输出"第N章 xxx"标题行，自动剥离
        text = text.replace(/^\s*(第\s*\d+\s*章[^\n]{0,30})\n+/, '');
        st.currentNum = Number($('#genNum').value) || 1;
        const t = $('#genTitle').value.trim();
        $('#chapTitle').value = t ? `第${st.currentNum}章 ${t}` : `第${st.currentNum}章`;
      }
      ed.value = text;
    }
    st.dirty = true;
    $('#wordCount').textContent = ed.value.length + ' 字';
    toast('已写入编辑器，记得点「保存章节」（Ctrl+S）', 'ok');
  },

  compareDialog() {
    const st = this.state;
    if (!st.genText) return;
    const mask = openModal('原文 vs 生成结果', `
      <div class="compare-grid">
        <div><div class="pane-title">原文（${fmtNum(st.srcText.length)} 字）</div>
          <div class="pane">${esc(st.srcText)}</div></div>
        <div><div class="pane-title">生成结果（${fmtNum(st.genText.length)} 字）</div>
          <div class="pane">${esc(st.genText)}</div></div>
      </div>`,
      [{ label: '采用生成结果', onClick: (m, close) => { this.applyGen(false); close(); } }]);
    $('.modal', mask).classList.add('wide');
  },

  async saveGenAsOutline() {
    const st = this.state;
    if (!st.genText) return;
    const mode = $('#genMode').value;
    const title = mode === 'full_outline' ? '总纲' : `分卷细纲_${new Date().toLocaleString('zh', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' })}`;
    try {
      await api(`/api/books/${encodeURIComponent(App.currentBook)}/materials/outlines`, {
        method: 'POST', body: { title, text: st.genText },
      });
      toast(`已存入大纲库：${title}`, 'ok');
    } catch (e) { toast(e.message, 'err'); }
  },

  async previewContext() {
    const body = this.buildGenBody();
    if (body.mode !== 'chapter') return toast('仅「续写章节」模式支持上下文预览', 'warn');
    toast('组装上下文中……');
    try {
      const r = await api('/api/generate/preview', { method: 'POST', body });
      const rows = r.debug.sections.map(s => `<tr><td>${esc(s.name)}</td><td>${fmtNum(s.chars)} 字</td></tr>`).join('');
      openModal('上下文组装预览', `
        <table class="tbl"><tr><th>注入板块</th><th>字数</th></tr>${rows}</table>
        <p class="muted" style="margin:8px 0">system ${fmtNum(r.debug.system_chars)} 字 · user ${fmtNum(r.debug.user_chars)} 字 · RAG 命中 ${r.debug.rag_hits} 条</p>
        <details><summary>查看完整 System 提示</summary><pre class="code">${esc(r.system)}</pre></details>
        <details><summary>查看完整 User 内容</summary><pre class="code">${esc(r.user)}</pre></details>`);
    } catch (e) { toast(e.message, 'err'); }
  },
};

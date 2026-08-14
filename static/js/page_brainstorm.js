/* 头脑风暴：与 AI 策划编辑多轮对话（v12），历史按书保存在浏览器本地 */
window.Pages = window.Pages || {};

Pages.brainstorm = {
  state: { msgs: [], streaming: false },

  key() { return `brainstorm:${App.currentBook}`; },

  load() {
    try { this.state.msgs = JSON.parse(localStorage.getItem(this.key()) || '[]'); }
    catch (_) { this.state.msgs = []; }
  },

  persist() { localStorage.setItem(this.key(), JSON.stringify(this.state.msgs.slice(-40))); },

  render(main) {
    if (!App.requireBook()) return;
    this.load();
    main.innerHTML = `
      <h2 class="page-title">💡 头脑风暴 <span class="muted">《${esc(App.book()?.name || '')}》</span></h2>
      <div class="page-sub">和 AI 策划编辑聊剧情：卡文求点子、讨论走向利弊、推演人物动机。对话历史按书保存在本机浏览器</div>
      <div class="card" style="display:flex;flex-direction:column;height:calc(100vh - 200px)">
        <div id="bsLog" style="flex:1;overflow-y:auto;padding:4px 6px"></div>
        <div class="row" style="margin-top:10px">
          <label class="muted" style="display:flex;align-items:center;gap:5px">
            <input type="checkbox" id="bsCtx" checked style="width:auto"> 带上本书资料</label>
          <button class="btn ghost small" id="bsClear">🗑 清空对话</button>
        </div>
        <div class="row" style="margin-top:8px">
          <textarea id="bsInput" rows="2" placeholder="例如：主角下一卷要不要黑化？给我三个方向分析利弊（Ctrl+Enter 发送）" style="flex:1"></textarea>
          <button class="btn" id="bsSend" style="align-self:flex-end">发送</button>
        </div>
      </div>`;
    this.renderLog();
    $('#bsSend').onclick = () => this.send();
    $('#bsInput').addEventListener('keydown', e => {
      if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); this.send(); }
    });
    $('#bsClear').onclick = () => {
      if (!confirm('清空当前书籍的全部对话？')) return;
      this.state.msgs = [];
      this.persist();
      this.renderLog();
    };
  },

  renderLog() {
    const log = $('#bsLog');
    if (!log) return;
    log.innerHTML = this.state.msgs.map(m => `
      <div style="margin-bottom:12px">
        <div class="muted" style="margin-bottom:3px">${m.role === 'user' ? '🧑 你' : '🤖 策划编辑'}</div>
        <div style="background:${m.role === 'user' ? 'var(--accent-soft)' : 'var(--bg3)'};
             border-radius:10px;padding:10px 13px;white-space:pre-wrap;line-height:1.8">${esc(m.content)}</div>
      </div>`).join('') || '<p class="muted" style="padding:20px">还没有对话。试试问：这本书接下来三章怎么安排最抓人？</p>';
    log.scrollTop = log.scrollHeight;
  },

  send() {
    const st = this.state;
    if (st.streaming) return toast('AI 正在回复中', 'warn');
    const input = $('#bsInput');
    const text = input.value.trim();
    if (!text) return;
    st.msgs.push({ role: 'user', content: text });
    input.value = '';
    st.msgs.push({ role: 'assistant', content: '' });
    st.streaming = true;
    this.renderLog();
    const idx = st.msgs.length - 1;
    apiStream('/api/chat', {
      book_id: App.currentBook,
      with_context: $('#bsCtx').checked,
      messages: st.msgs.slice(0, -1),
    }, {
      onDelta: t => {
        st.msgs[idx].content += t;
        this.renderLog();
      },
      onDone: () => {
        st.streaming = false;
        this.persist();
      },
      onError: m => {
        st.streaming = false;
        if (!st.msgs[idx].content) st.msgs.splice(idx, 1);
        this.persist();
        this.renderLog();
        toast(m, 'err', 7000);
      },
    });
  },
};

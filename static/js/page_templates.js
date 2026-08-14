/* 模板库：提示词模板管理 */
window.Pages = window.Pages || {};

Pages.templates = {
  async render(main) {
    await App.loadTemplates();
    main.innerHTML = `
      <h2 class="page-title">🧩 提示词模板库</h2>
      <div class="page-sub">写作/批量生成时可选用；内置 4 套风格模板，可自由新增修改</div>
      <div class="row" style="margin-bottom:14px">
        <button class="btn" id="btnNewTpl">＋ 新建模板</button>
        <button class="btn ghost" id="btnResetTpl">恢复内置模板</button>
      </div>
      <div class="book-grid" id="tplGrid"></div>`;
    $('#btnNewTpl').onclick = () => this.editDialog(null);
    $('#btnResetTpl').onclick = async () => {
      await api('/api/templates/reset', { method: 'POST' });
      toast('内置模板已恢复', 'ok');
      this.render(main);
    };
    $('#tplGrid').innerHTML = App.templates.map(t => `
      <div class="book-card" data-id="${esc(t.id)}">
        <div class="bname">${esc(t.name)}</div>
        <div><span class="tag">${esc(t.category)}</span></div>
        <div class="muted" style="margin:8px 0">${esc(t.note || '')}</div>
        <div class="row">
          <button class="btn small ghost act-edit">编辑</button>
          <button class="btn small danger act-del">删除</button>
        </div>
      </div>`).join('') || '<div class="muted">暂无模板</div>';
    $all('#tplGrid .book-card').forEach(card => {
      const t = App.templates.find(x => x.id === card.dataset.id);
      $('.act-edit', card).onclick = () => this.editDialog(t);
      $('.act-del', card).onclick = async () => {
        if (!confirm(`删除模板「${t.name}」？`)) return;
        await api(`/api/templates/${t.id}`, { method: 'DELETE' });
        toast('已删除', 'ok');
        this.render(main);
      };
    });
  },

  editDialog(tpl) {
    openModal(tpl ? '编辑模板' : '新建模板', `
      <label class="f">模板名称 *</label>
      <input id="tplName" value="${esc(tpl?.name || '')}">
      <label class="f">分类</label>
      <input id="tplCat" value="${esc(tpl?.category || '自定义')}">
      <label class="f">备注</label>
      <input id="tplNote" value="${esc(tpl?.note || '')}">
      <label class="f">System 提示词内容 *（写作时作为系统指令）</label>
      <textarea id="tplSystem" rows="14">${esc(tpl?.system || '')}</textarea>`,
      [{ label: '保存', onClick: async (mask, close) => {
        const body = {
          id: tpl?.id,
          name: $('#tplName', mask).value.trim(),
          category: $('#tplCat', mask).value.trim(),
          note: $('#tplNote', mask).value.trim(),
          system: $('#tplSystem', mask).value,
        };
        if (!body.name || !body.system.trim()) return toast('名称与内容不能为空', 'warn');
        try {
          await api('/api/templates', { method: 'POST', body });
          close();
          toast('已保存', 'ok');
          this.render($('#main'));
        } catch (e) { toast(e.message, 'err'); }
      } }]);
  },
};

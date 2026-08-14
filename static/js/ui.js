/* UI 工具：DOM 构建、Toast、模态框 */
function $(sel, root = document) { return root.querySelector(sel); }
function $all(sel, root = document) { return [...root.querySelectorAll(sel)]; }

function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g,
    c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function fmtNum(n) {
  n = Number(n || 0);
  if (n >= 10000) return (n / 10000).toFixed(1) + '万';
  return String(n);
}

function toast(msg, type = 'info', ms = 3200) {
  const box = $('#toast-box');
  const t = document.createElement('div');
  t.className = 'toast ' + (type === 'ok' ? 'ok' : type === 'err' ? 'err' : type === 'warn' ? 'warn' : '');
  t.textContent = msg;
  box.appendChild(t);
  setTimeout(() => t.remove(), ms);
}

/* 模态框：content 为 HTML 字符串；返回 modal 元素。actions: [{label, cls, onClick}] */
function openModal(title, contentHtml, actions = []) {
  const root = $('#modal-root');
  const mask = document.createElement('div');
  mask.className = 'modal-mask';
  mask.innerHTML = `<div class="modal"><h3>${esc(title)}</h3>
    <div class="modal-body">${contentHtml}</div>
    <div class="modal-actions"></div></div>`;
  const actBox = $('.modal-actions', mask);
  const close = () => mask.remove();
  const cancelBtn = document.createElement('button');
  cancelBtn.className = 'btn ghost';
  cancelBtn.textContent = '关闭';
  cancelBtn.onclick = close;
  actBox.appendChild(cancelBtn);
  for (const a of actions) {
    const b = document.createElement('button');
    b.className = 'btn ' + (a.cls || '');
    b.textContent = a.label;
    b.onclick = () => a.onClick(mask, close);
    actBox.appendChild(b);
  }
  mask.addEventListener('mousedown', e => { if (e.target === mask) close(); });
  const onKey = e => {
    if (e.key === 'Escape') {
      close();
      document.removeEventListener('keydown', onKey);
    }
  };
  document.addEventListener('keydown', onKey);
  root.appendChild(mask);
  return mask;
}

async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    toast('已复制到剪贴板', 'ok');
    return;
  } catch (_) { /* 走降级路径 */ }
  // 迭代一修复：clipboard API 不可用时用隐藏 textarea 降级复制，
  // 保持纯文本原样（解决 NotebookLM 指令复制格式错乱/失败）
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.cssText = 'position:fixed;left:-9999px;top:0';
    document.body.appendChild(ta);
    ta.select();
    document.execCommand('copy');
    ta.remove();
    toast('已复制到剪贴板', 'ok');
  } catch (_) {
    toast('复制失败，请手动选择复制', 'err');
  }
}

function download(filename, text) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type: 'text/plain;charset=utf-8' }));
  a.download = filename;
  a.click();
  URL.revokeObjectURL(a.href);
}

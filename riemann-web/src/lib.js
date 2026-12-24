/* ===== lib.js：全局工具、弹窗、动作表 ===== */
'use strict';

const Actions = {};
const Views = {};
const Ui = {
  bankKey: 'all',
  collapsed: {},
  wrongExpanded: '',
  favExpanded: '',
  scanExpanded: '',
  todayList: [],
  todayKey: '',
  // 练习页状态
  practice: null,
  practiceMode: 'practice',
  showSimilar: false,
  showAnalysis: true,
  showCard: false,
  cardFlash: '',
  yesterday: '',
  // 扫描页状态
  scan: { hasImage: false, mode: 'enhance', canvas: null, ctx: null, original: null, bitmapW: 0, bitmapH: 0, srcImage: null, busy: false, previewSrc: '', previewId: '' },
};

const App = {
  user: null,
  store: null,
  mod: null,
  route: { name: 'home', params: {} },
};

function esc(v) {
  return String(v === null || v === undefined ? '' : v).replace(/[&<>"']/g, (c) => (
    { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]
  ));
}

function showToast(msg, ms) {
  const t = document.getElementById('toast');
  if (!t) return;
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(showToast.timer);
  showToast.timer = setTimeout(() => t.classList.remove('show'), ms || 1800);
}

function modalRoot() { return document.getElementById('modal-root'); }

let modalResolve = null;
let sheetResolve = null;

function settleModal(v) {
  const f = modalResolve;
  modalResolve = null;
  sheetResolve = null;
  modalRoot().innerHTML = '';
  if (f) f(v);
}

function settleSheet(v) {
  const f = sheetResolve;
  sheetResolve = null;
  modalResolve = null;
  modalRoot().innerHTML = '';
  if (f) f(v);
}

/** 确认弹窗：返回 Promise<boolean> */
function confirmModal(opts) {
  return new Promise((resolve) => {
    modalResolve = resolve;
    const title = opts.title || '提示';
    const content = opts.content || '';
    const danger = !!opts.danger;
    modalRoot().innerHTML =
      '<div class="modal-wrap" data-act="modal-cancel">' +
        '<div class="modal">' +
          '<h3>' + esc(title) + '</h3>' +
          '<div class="m-body center">' + esc(content) + '</div>' +
          '<div class="modal-actions">' +
            '<button class="btn ghost" data-act="modal-cancel">' + esc(opts.cancelText || '取消') + '</button>' +
            '<button class="btn ' + (danger ? 'danger' : '') + '" data-act="modal-ok">' + esc(opts.confirmText || '确定') + '</button>' +
          '</div>' +
        '</div>' +
      '</div>';
  });
}

/** 信息弹窗（仅「知道了」） */
function infoModal(opts) {
  modalResolve = null;
  modalRoot().innerHTML =
    '<div class="modal-wrap" data-act="modal-cancel">' +
      '<div class="modal">' +
        '<h3>' + esc(opts.title || '') + '</h3>' +
        '<div class="m-body' + (opts.center ? ' center' : '') + '">' + (opts.bodyHtml || '') + '</div>' +
        '<div class="modal-actions"><button class="btn" data-act="modal-ok">' + esc(opts.buttonText || '知道了') + '</button></div>' +
      '</div>' +
    '</div>';
}

/** 底部单选面板：返回 Promise<value|null> */
function optionSheet(opts) {
  return new Promise((resolve) => {
    sheetResolve = resolve;
    const items = (opts.options || []).map((o) => {
      const on = o.value === opts.current;
      return '<button class="opt-item' + (on ? ' on' : '') + '" data-act="sheet-pick" data-value="' + esc(String(o.value)) + '">' +
        '<span>' + esc(o.label) + '</span>' + (on ? '<span>✓</span>' : '') + '</button>';
    }).join('');
    modalRoot().innerHTML =
      '<div class="mask" data-act="sheet-cancel"></div>' +
      '<div class="sheet"><div class="sheet-head"><span class="sheet-title">' + esc(opts.title || '') + '</span>' +
      '<button class="sheet-close" data-act="sheet-cancel">取消</button></div>' +
      '<div class="opt-list">' + items + '</div></div>';
  });
}

/** 图片预览弹窗（我的扫描件） */
function imageModal(opts) {
  modalRoot().innerHTML =
    '<div class="modal-wrap" data-act="modal-cancel">' +
      '<div class="modal">' +
        '<img class="modal-img" src="' + esc(opts.src) + '" alt="扫描件预览">' +
        '<div class="m-body center" style="font-size:12px">' + esc(opts.caption || '') + '</div>' +
        '<div class="modal-actions">' +
          '<button class="btn ghost" data-act="modal-ok">关闭</button>' +
          '<button class="btn danger" data-act="scan-del" data-id="' + esc(opts.id) + '">删除</button>' +
        '</div>' +
      '</div>' +
    '</div>';
}

async function api(path, opts) {
  const merged = Object.assign({ headers: { 'Content-Type': 'application/json' } }, opts || {});
  const res = await fetch(path, merged);
  let data = null;
  try { data = await res.json(); } catch (e) { data = null; }
  if (!res.ok) {
    const err = new Error((data && data.error) || ('请求失败（' + res.status + '）'));
    err.status = res.status;
    throw err;
  }
  return data;
}

/* ---------- 全局点击代理 ---------- */
document.addEventListener('click', (ev) => {
  const t = ev.target.closest('[data-act]');
  if (!t) return;
  const act = t.dataset.act;
  if (act === 'modal-ok') { settleModal(true); return; }
  if (act === 'modal-cancel') {
    if (t.classList.contains('modal-wrap') && ev.target !== t) return;
    settleModal(false);
    return;
  }
  if (act === 'sheet-pick') { settleSheet(t.dataset.value); return; }
  if (act === 'sheet-cancel') {
    if (t.classList.contains('mask') && ev.target !== t) return;
    settleSheet(null);
    return;
  }
  const fn = Actions[act];
  if (!fn) return;
  ev.preventDefault();
  Promise.resolve(fn(t, ev)).catch((err) => {
    if (err && err.status === 401) { location.href = '/brush/'; return; }
    showToast((err && err.message) || '操作失败，请重试');
  });
});

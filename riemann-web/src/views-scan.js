/* ===== views-scan.js：扫描做题（选图 → 增强 / 黑白 → 保存到我的扫描，全部在本机处理） ===== */

const SCAN_MAX_EDGE = 1600;
const SCAN_SAVE_EDGE = 1280;
const SCAN_MODES = [
  { key: 'original', name: '原图' },
  { key: 'enhance', name: '增强' },
  { key: 'binary', name: '黑白' },
];

function renderScan() {
  const s = Ui.scan;
  const scans = App.store.getScanList().data || [];
  const head = topbar('扫描做题', { backAct: 'scan-back' });

  const stageHtml = s.hasImage
    ? '<div class="scan-stage" id="scan-stage"></div>' +
      '<div class="scan-modes">' + SCAN_MODES.map((m) => (
        '<button class="scan-mode' + (s.mode === m.key ? ' on' : '') + '" data-act="scan-mode" data-mode="' + m.key + '">' + m.name + '</button>'
      )).join('') + '</div>' +
      '<div style="display:flex;gap:8px;margin-top:12px">' +
        '<button class="btn ghost" data-act="scan-replace">换一张</button>' +
        '<button class="btn green" data-act="scan-save"' + (s.busy ? ' disabled' : '') + '>' + (s.busy ? '正在处理…' : '保存到我的扫描') + '</button>' +
      '</div>'
    : '<button class="btn" data-act="scan-choose" style="margin-top:14px">拍照 / 选择图片</button>';

  const scansHtml = scans.length
    ? '<div class="scan-list">' + scans.map((sc) => (
        '<div class="scan-thumb">' +
          '<img src="' + esc(sc.dataUrl) + '" alt="扫描件" data-act="scan-view" data-id="' + esc(sc.id) + '">' +
          '<div class="cap"><b>' + esc(MODE_NAMES[sc.mode] || '增强') + '</b><span>' + esc(formatDateTime(sc.createdAt)) + '</span></div>' +
        '</div>'
      )).join('') + '</div>'
    : '<div class="muted" style="font-size:12.5px;margin-top:8px;line-height:1.7">还没有扫描件。保存后的图片会出现在这里，点击可放大预览或删除。</div>';

  return '<div class="page full">' + head +
    '<div class="scan-wrap">' +
      '<div class="card">' +
        '<p class="scan-tip">拍照或从相册选一张纸质题：增强会自动去灰底、去阴影，黑白会转成清晰的黑白稿。图片只在本机处理并保存在当前浏览器里，不上传服务器。</p>' +
        stageHtml +
      '</div>' +
      '<div class="card">' +
        '<div style="display:flex;align-items:center;justify-content:space-between">' +
          '<span class="sec-title" style="font-size:15px">我的扫描</span>' +
          '<span class="muted" style="font-size:12px">共 ' + scans.length + ' 张</span>' +
        '</div>' +
        scansHtml +
      '</div>' +
    '</div>' +
  '</div>';
}

function renderScanCanvas(mode) {
  const s = Ui.scan;
  if (!s.ctx || !s.original) return;
  if (mode === 'original') {
    s.ctx.putImageData(s.original, 0, 0);
    return;
  }
  // 传副本给图像算法，原始像素保留用于再次切换处理方式
  const gray = new Uint8ClampedArray(s.original.data);
  const processed = App.mod.img.processRGBA(gray, mode);
  const out = new ImageData(processed, s.bitmapW, s.bitmapH);
  s.ctx.putImageData(out, 0, 0);
}

function setupScanCanvas(img) {
  const s = Ui.scan;
  const natW = img.naturalWidth || img.width || 1;
  const natH = img.naturalHeight || img.height || 1;
  const scale = Math.min(1, SCAN_MAX_EDGE / Math.max(natW, natH));
  const bw = Math.max(1, Math.round(natW * scale));
  const bh = Math.max(1, Math.round(natH * scale));
  const canvas = document.createElement('canvas');
  canvas.width = bw;
  canvas.height = bh;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) {
    s.busy = false;
    showToast('当前浏览器不支持图片处理');
    renderRoute();
    return;
  }
  ctx.drawImage(img, 0, 0, bw, bh);
  let original;
  try {
    original = ctx.getImageData(0, 0, bw, bh);
  } catch (e) {
    s.busy = false;
    showToast('图片处理失败，请换一张');
    renderRoute();
    return;
  }
  s.canvas = canvas;
  s.ctx = ctx;
  s.original = original;
  s.bitmapW = bw;
  s.bitmapH = bh;
  s.hasImage = true;
  s.mode = 'enhance';
  s.busy = false;
  renderScanCanvas('enhance');
  renderRoute();
}

function loadScanImage(file) {
  if (!file || !/^image\//.test(file.type || '')) {
    showToast('请选择图片文件');
    return;
  }
  Ui.scan.busy = true;
  renderRoute();
  const url = URL.createObjectURL(file);
  const img = new Image();
  img.onload = () => {
    URL.revokeObjectURL(url);
    setupScanCanvas(img);
  };
  img.onerror = () => {
    URL.revokeObjectURL(url);
    Ui.scan.busy = false;
    showToast('图片读取失败，请换一张');
    renderRoute();
  };
  img.src = url;
}

function onScanFile(ev) {
  const input = ev.target;
  const file = input.files && input.files[0];
  input.value = '';
  if (file) loadScanImage(file);
}

Object.assign(Actions, {
  'scan-back'() { go('#/home'); },
  'scan-choose'() {
    const input = document.getElementById('scan-file');
    if (input) { input.value = ''; input.click(); }
  },
  'scan-replace'() {
    const input = document.getElementById('scan-file');
    if (input) { input.value = ''; input.click(); }
  },
  'scan-mode'(t) {
    const s = Ui.scan;
    const mode = t.dataset.mode;
    if (!s.hasImage || s.mode === mode) return;
    s.mode = mode;
    renderScanCanvas(mode);
    renderRoute();
  },
  'scan-save'() {
    const s = Ui.scan;
    if (s.busy || !s.hasImage || !s.canvas) return;
    s.busy = true;
    renderRoute();
    // 另存一份不超过 SCAN_SAVE_EDGE 的 JPEG，避免本地存储爆掉
    try {
      const maxEdge = Math.max(s.bitmapW, s.bitmapH);
      const scale = Math.min(1, SCAN_SAVE_EDGE / maxEdge);
      const sw = Math.max(1, Math.round(s.bitmapW * scale));
      const sh = Math.max(1, Math.round(s.bitmapH * scale));
      const out = document.createElement('canvas');
      out.width = sw;
      out.height = sh;
      const octx = out.getContext('2d');
      octx.fillStyle = '#ffffff';
      octx.fillRect(0, 0, sw, sh);
      octx.drawImage(s.canvas, 0, 0, s.bitmapW, s.bitmapH, 0, 0, sw, sh);
      const dataUrl = out.toDataURL('image/jpeg', 0.82);
      const r = App.store.addScan({ dataUrl: dataUrl, mode: s.mode, width: sw, height: sh });
      s.busy = false;
      if (r.error) {
        showToast(r.error === 'STORAGE_FULL' ? '本机存储空间不足，请先删除一些扫描件' : '保存失败，请重试', 2400);
      } else {
        showToast('已保存到我的扫描');
      }
    } catch (e) {
      s.busy = false;
      showToast('保存失败，请重试');
    }
    renderRoute();
  },
  'scan-view'(t) {
    const id = t.dataset.id;
    const sc = (App.store.getScanList().data || []).filter((it) => it.id === id)[0];
    if (!sc) return;
    imageModal({
      src: sc.dataUrl,
      caption: (MODE_NAMES[sc.mode] || '增强') + ' · ' + formatDateTime(sc.createdAt) + ' · ' + sc.width + '×' + sc.height,
      id: sc.id,
    });
  },
  async 'scan-del'(t) {
    const id = t.dataset.id;
    modalRoot().innerHTML = '';
    const ok = await confirmModal({ title: '删除扫描件', content: '删除后该图片将从本机移除，不可恢复。', confirmText: '删除', danger: true });
    if (!ok) return;
    const r = App.store.removeScan(id);
    if (r.error) { showToast('删除失败'); return; }
    showToast('已删除');
    renderRoute();
  },
});

Views.scan = {
  render: renderScan,
  mount() {
    const stage = document.getElementById('scan-stage');
    if (stage && Ui.scan.canvas) stage.appendChild(Ui.scan.canvas);
  },
};

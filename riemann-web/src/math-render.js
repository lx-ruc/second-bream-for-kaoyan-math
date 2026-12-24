/* ===== math-render.js：把题目 blocks 渲染成 HTML（对应小程序 math-block 组件） ===== */

/** blocks: [{t:'tx'|'lim'|'fr'|'mx', ...}]，返回 HTML 字符串（所有字段均已转义） */
function renderBlocks(blocks, size) {
  const arr = Array.isArray(blocks) ? blocks : [];
  const small = size === 'small' ? ' mb-small' : '';
  const lines = arr.map((b) => {
    const t = b && b.t;
    if (t === 'lim') {
      return '<div class="mb-line"><span class="mb-lim-wrap">' +
        '<span class="mb-lim"><span class="mb-lim-word">lim</span><span class="mb-lim-sub">' + esc(b.sub || '') + '</span></span>' +
        '<span class="mb-lim-body">' + esc(b.v || '') + '</span>' +
      '</span></div>';
    }
    if (t === 'fr') {
      return '<div class="mb-line"><span class="mb-frac">' +
        '<span class="mb-frac-num">' + esc(b.n || '') + '</span>' +
        '<span class="mb-frac-bar"></span>' +
        '<span class="mb-frac-den">' + esc(b.d || '') + '</span>' +
      '</span></div>';
    }
    if (t === 'mx') {
      const left = b.bar === '[' ? '[' : '|';
      const right = b.bar === '[' ? ']' : '|';
      const rows = (b.rows || []).map((row) => (
        '<span class="mb-row">' + (row || []).map((cell) => '<span class="mb-cell">' + esc(cell) + '</span>').join('') + '</span>'
      )).join('');
      return '<div class="mb-line"><span class="mb-mx">' +
        '<span class="mb-bracket">' + left + '</span>' +
        '<span class="mb-grid">' + rows + '</span>' +
        '<span class="mb-bracket">' + right + '</span>' +
      '</span></div>';
    }
    return '<div class="mb-line"><span class="mb-text">' + esc(b.v || '') + '</span></div>';
  }).join('');
  return '<div class="mb' + small + '">' + lines + '</div>';
}

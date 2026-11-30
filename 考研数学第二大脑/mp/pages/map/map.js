const E = require('../../utils/engine.js');
const ST = require('../../utils/syllabus-tree.js');

const VOLS = [
  { k: '1', n: '数学一' },
  { k: '2', n: '数学二' },
  { k: '3', n: '数学三' },
];

Page({
  data: {
    vols: VOLS,
    vol: '1',
    list: [],
    open: '',
    detail: null,
    filter: 'all',
    hotCount: 0,
    totalCount: 0,
  },

  onShow() {
    const vol = wx.getStorageSync('ekb.vol') || '1';
    const focus = wx.getStorageSync('ekb.focusKp');
    this.setData({ vol: vol });
    this.build(vol);
    if (focus) {
      wx.removeStorageSync('ekb.focusKp');
      this.openKp(focus);
    }
  },

  onVol(e) {
    const v = e.currentTarget.dataset.v;
    if (v === this.data.vol) return;
    wx.setStorageSync('ekb.vol', v);
    this.setData({ vol: v, open: '', detail: null });
    this.build(v);
  },

  setFilter(e) {
    const f = e.currentTarget.dataset.f;
    this.setData({ filter: f });
    this.build(this.data.vol);
  },

  build(vol) {
    let list = E.listByVol(vol);
    const hotCount = list.filter(function (x) { return x.n6 >= 3; }).length;
    const totalCount = list.length;
    const f = this.data.filter;
    if (f === 'hot') list = list.filter(function (x) { return x.n6 >= 3; });
    if (f === 'cold') list = list.filter(function (x) { return x.n6 < 3; });
    if (f === 'jj') list = list.filter(function (x) { return x.jj; });
    this.setData({ list: list, hotCount: hotCount, totalCount: totalCount });
  },

  tapKp(e) {
    const id = e.currentTarget.dataset.id;
    if (this.data.open === id) {
      this.setData({ open: '', detail: null });
      return;
    }
    this.openKp(id);
  },

  openKp(id) {
    const node = E.KP_BY_ID[id];
    if (!node) return;
    const vol = this.data.vol;
    const h = E.heat(node, vol);
    const bars = E.yearBars(node, vol);
    const maxN = Math.max.apply(null, bars.map(function (b) { return b.n; })) || 1;
    const qs = node.qs.filter(function (q) { return q[0] === vol; })
      .sort(function (a, b) { return b[1] - a[1] || a[2] - b[2]; })
      .map(function (q) {
        // 同一考点同年可能出两道题（选择+解答），key 必须带题号才唯一
        return { k: q[1] + '-' + q[2], y: q[1], no: q[2], t: q[3], sc: q[4], has: q[5] === 1 };
      });
    const fams = (node.fam[vol] || []).map(function (f) { return { n: f.n, t: f.t }; });
    // 反查大纲考点（人工映射表）：有则给「在大纲中的位置」入口，没有就如实说尚未映射
    const sylAtoms = ST.kpAtoms(id);
    this.setData({
      open: id,
      detail: {
        id: id,
        name: node.name,
        n6: h.n6,
        total: h.total,
        hasJJ: !!node.jj[vol],
        url: node.jj[vol] ? node.jj[vol].u : '',
        chap: node.chap[vol] || '',
        bars: bars.map(function (b) { return { y: b.y, n: b.n, h: Math.round(b.n / maxN * 100), recent: b.recent }; }),
        qs: qs,
        fams: fams,
        hasStem: qs.filter(function (q) { return q.has; }).length,
        sylAtoms: sylAtoms,
        sylCount: sylAtoms.length,
        sylText: sylAtoms.map(function (a) { return a.chapterTitle.replace(/^[一二三四五六七八九十]+、/, '') + ' · ' + a.text; }).join('\n'),
      },
    });
  },

  /**
   * 「在大纲中的位置」→ 大纲考点树页，带上当前卷与命中的原子考点自动展开。
   * 优先跳当前卷也适用的考点；当前卷没有（只在别的卷挂了）就跳该考点适用的第一卷。
   * 没有任何映射：toast 如实提示，不进。
   */
  goSylTree() {
    const d = this.data.detail;
    if (!d || !d.sylAtoms || !d.sylAtoms.length) {
      wx.showToast({ title: '该考点尚未映射到大纲考点', icon: 'none' });
      return;
    }
    const vol = this.data.vol;
    let hit = d.sylAtoms.filter(function (a) { return a.vols.indexOf(vol) >= 0; })[0];
    let to = vol;
    if (!hit) {
      hit = d.sylAtoms[0];
      to = hit.vols[0] || vol;
    }
    wx.navigateTo({
      url: '/pages/syllabus-tree/syllabus-tree?vol=' + to + '&atom=' + hit.id,
    });
  },

  copyUrl() {
    const d = this.data.detail;
    if (!d || !d.url) {
      wx.showToast({ title: '这个考点还没有精讲', icon: 'none' });
      return;
    }
    wx.setClipboardData({
      data: d.url,
      success: function () {
        wx.showToast({ title: '链接已复制，去腾讯文档打开', icon: 'none' });
      },
    });
  },

  /** 点出场记录 → 真题详情页（分包）。has=false 只有坐标没有原文，不进 */
  goExam(e) {
    if (!e.currentTarget.dataset.has) return;
    wx.navigateTo({
      url: '/packageExam/pages/exam/exam?vol=' + this.data.vol +
        '&y=' + e.currentTarget.dataset.y + '&o=' + e.currentTarget.dataset.no +
        '&kpName=' + encodeURIComponent(this.data.detail.name || ''),
    });
  },
});

const E = require('../../utils/engine.js');
const ST = require('../../utils/syllabus-tree.js');
const DEC = require('../../utils/decade.js');
const QB = require('../../utils/qbank.js');

const VOLS = [
  { k: '1', n: '数学一' },
  { k: '2', n: '数学二' },
  { k: '3', n: '数学三' },
];

// 三个统计口径并列，谁也替代不了谁：
//   近6年  2021-2026 题型调整后，判断「现在考不考」
//   09-26  2009-2026 现行大纲下累计考了多少
//   87-26  1987-2026 四十年累计；其中 1987-2008 那 22 年是题面逐题判定来的，可信度弱一档
const SORTS = [
  { k: 'n6', n: '近6年' },
  { k: 'all', n: '09-26' },
  { k: 'y40', n: '87-26' },
];

Page({
  data: {
    vols: VOLS,
    sorts: SORTS,
    sort: 'n6',
    vol: '1',
    list: [],
    open: '',
    detail: null,
    filter: 'all',
    hotCount: 0,
    goneCount: 0,
    coveredCount: 0,
    arcCovered: 0,
    totalCount: 0,
    // 40 年真题库（1987-2026）。逐考点统计从 1987 起（archive 段靠题面判定补上）。
    decade: null,
    decadeLine: null,
    decadeRange: null,
    decadeOpen: false,
    decadeVolSeats: 0,
  },

  onShow() {
    const vol = wx.getStorageSync('ekb.vol') || '1';
    const focus = wx.getStorageSync('ekb.focusKp');
    this.setData({ vol: vol });
    this.build(vol);
    this.buildDecade(vol);
    if (focus) {
      wx.removeStorageSync('ekb.focusKp');
      this.openKp(focus);
    }
  },

  onVol(e) {
    const v = e.currentTarget.dataset.v;
    if (v === this.data.vol) return;
    wx.setStorageSync('ekb.vol', v);
    QB.writeVol(wx, v);
    this.setData({ vol: v, open: '', detail: null });
    this.build(v);
    this.buildDecade(v);
  },

  /**
   * 40 年真题库区块。只陈述「哪年到哪年有多少题」以及两段数据来源的差别；
   * 逐考点结论一律由 listByVol / fullHeat 给，不在这里算。
   */
  buildDecade(vol) {
    this.setData({
      decade: DEC.headline(),
      decadeLine: DEC.timeline(),
      decadeRange: DEC.yearRange(vol),
      decadeVolSeats: DEC.volTotal(vol),
    });
  },

  toggleDecade() {
    this.setData({ decadeOpen: !this.data.decadeOpen });
  },

  setFilter(e) {
    const f = e.currentTarget.dataset.f;
    this.setData({ filter: f });
    this.build(this.data.vol);
  },

  setSort(e) {
    const s = e.currentTarget.dataset.s;
    if (s === this.data.sort) return;
    this.setData({ sort: s });
    this.build(this.data.vol);
  },

  build(vol) {
    let list = E.listByVol(vol);
    // 三个计数都在过滤前算，不受当前筛选影响
    const hotCount = list.filter(function (x) { return x.n6 >= 3; }).length;
    const goneCount = list.filter(function (x) { return x.n6 === 0 && x.total > 0; }).length;
    const coveredCount = list.filter(function (x) { return x.total > 0; }).length;
    // 87-26 口径下「一次没考过」要用 40 年算，否则会把只在 2008 前考过的考点
    // 说成没考过——那正是这次补上 archive 段要修掉的错。
    const arcCovered = list.filter(function (x) { return x.all > 0; }).length;
    const totalCount = list.length;
    const f = this.data.filter;
    if (f === 'hot') list = list.filter(function (x) { return x.n6 >= 3; });
    if (f === 'cold') list = list.filter(function (x) { return x.n6 < 3; });
    if (f === 'jj') list = list.filter(function (x) { return x.jj; });
    // 默认近六年优先；切到 09-26 按 18 年累计排，切到 87-26 按 40 年累计排
    const sort = this.data.sort;
    if (sort === 'all') {
      list = list.slice().sort(function (a, b) { return b.total - a.total || b.n6 - a.n6; });
    } else if (sort === 'y40') {
      list = list.slice().sort(function (a, b) { return b.all - a.all || b.n6 - a.n6; });
    }
    this.setData({
      list: list,
      hotCount: hotCount,
      goneCount: goneCount,
      coveredCount: coveredCount,
      arcCovered: arcCovered,
      totalCount: totalCount,
    });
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
    const h = E.fullHeat(node, vol);
    const bars = E.yearBars40(node, vol);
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
        total: h.total09,
        arc: h.arc,
        all: h.all,
        old: h.old,
        years: h.years09,
        arcYears: h.arcYears,
        span: h.years09 ? (h.first09 + '-' + h.last09) : '',
        hasJJ: !!node.jj[vol],
        url: node.jj[vol] ? node.jj[vol].u : '',
        chap: node.chap[vol] || '',
        bars: bars.map(function (b) {
          // 40 根柱，年份标签每 5 年一个，否则字会挤成一团
          return { y: b.y, n: b.n, h: Math.round(b.n / maxN * 100), era: b.era, lab: b.y % 5 === 0 };
        }),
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

  /** 公式随身看（分包页面）。卷别在那边用独立的 ekb.paper，不影响本页 ekb.vol。 */
  goFormula() {
    wx.navigateTo({ url: '/packageFormula/pages/deck/deck' });
  },

  /** 历年真题库（三卷分包首页）：按当前卷跳对应分包。 */
  goBank() {
    const vol = this.data.vol || '1';
    QB.writeVol(wx, vol);
    wx.navigateTo({ url: QB.homeOf(vol) });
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

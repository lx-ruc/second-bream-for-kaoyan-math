/**
 * 题库首页：参考 zhenti.beokayy.club 的档案室布局
 *   顶栏品牌 → 卷别切换 → 统计英雄区 → 功能入口宫格 → 年份书本网格
 * 页面模板由三卷分包共用，卷别来自同包 vol.js。
 */
const qb = require('../../../utils/qbank.js');
const bank = require('../../data/qbank.js');
const VOL = require('../../vol.js');

function urlOf(page) {
  return qb.pageOf(VOL, page);
}

Page({
  data: {
    vol: '1',
    paperName: '',
    papers: [],
    stats: {
      from: 0,
      to: 0,
      span: 0,
      questions: 0,
      chapters: 0,
      kps: 0,
    },
    years: [],
    favCount: 0,
    wrongCount: 0,
    seenCount: 0,
  },

  onLoad() {
    qb.migrateLegacy(wx, bank, String(VOL));
    const paper = qb.paperOf(VOL);
    const st = qb.stats(bank);
    this.setData({
      vol: String(VOL),
      paperName: paper.n,
      papers: qb.PAPERS.map((p) => ({ k: p.k, n: p.n, short: p.short })),
      stats: {
        from: st.from,
        to: st.to,
        span: st.span,
        questions: st.questions,
        chapters: st.chapters,
        kps: st.kps,
      },
      years: st.years,
    });
  },

  onShow() {
    const vol = String(VOL);
    this.setData({
      vol: vol,
      favCount: qb.idsOf(wx, qb.FAV_KEY, vol).length,
      wrongCount: qb.idsOf(wx, qb.WRONG_KEY, vol).length,
      seenCount: qb.seenOf(wx, vol).length,
    });
  },

  switchVol(e) {
    const k = String(e.currentTarget.dataset.k || '');
    if (!qb.PAPERS.some((p) => p.k === k) || k === this.data.vol) return;
    qb.writeVol(wx, k);
    this.setData({ vol: k });
    const url = qb.homeOf(k);
    wx.redirectTo({
      url: url,
      fail: () => {
        wx.navigateTo({ url: url });
      },
    });
  },

  goBrowse() {
    wx.navigateTo({ url: urlOf('browse') });
  },

  goSearch() {
    wx.navigateTo({ url: urlOf('search') });
  },

  goRandom() {
    wx.navigateTo({ url: urlOf('question') + '?random=1' });
  },

  goList(e) {
    const mode = String(e.currentTarget.dataset.mode || '');
    if (['fav', 'wrong', 'seen'].indexOf(mode) === -1) return;
    wx.navigateTo({ url: urlOf('list') + '?mode=' + mode });
  },

  goYear(e) {
    const y = Number(e.currentTarget.dataset.y);
    if (!y) return;
    wx.navigateTo({ url: urlOf('list') + '?mode=year&year=' + y });
  },
});

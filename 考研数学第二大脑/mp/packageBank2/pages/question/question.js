/**
 * 题目详情：题干、选项、答案、解析、大纲原子考点、收藏/错题开关与上下题。
 * 参数：?id=<题号>&mode=year|kp|fav|wrong|seen（用于上一题/下一题）；
 *       或 ?random=1 随机抽题。
 */
const qb = require('../../../utils/qbank.js');
const bank = require('../../data/qbank.js');
const VOL = require('../../vol.js');

function contextQuery(ctx) {
  if (!ctx || !ctx.mode || ctx.mode === 'random') return '';
  const parts = ['mode=' + ctx.mode];
  if (ctx.mode === 'year') parts.push('year=' + ctx.year);
  if (ctx.mode === 'kp') {
    parts.push('chap=' + encodeURIComponent(ctx.chap));
    parts.push('kp=' + encodeURIComponent(ctx.kp));
  }
  return parts.join('&');
}

Page({
  data: {
    missing: false,
    q: {
      id: 0,
      year: 0,
      no: 0,
      type: '',
      srcPaper: '',
      score: 0,
      stem: '',
      answer: '',
      solution: '',
      chapter: '',
      subject: '',
      kp: '',
      pending: false,
    },
    options: [],
    atoms: [],
    fav: false,
    wrong: false,
    showAns: false,
    showSol: false,
    hasPrev: false,
    hasNext: false,
    randomMode: false,
  },

  onLoad(options) {
    qb.migrateLegacy(wx, bank, String(VOL));
    const o = options || {};
    if (o.random === '1' || o.random === 1) {
      this.ctx = { mode: 'random' };
      this.ctxList = [];
      this.show(qb.randomQuestion(bank), true);
      return;
    }

    const modes = ['year', 'kp', 'fav', 'wrong', 'seen'];
    this.ctx = {
      mode: modes.indexOf(o.mode) !== -1 ? o.mode : '',
      year: Number(o.year) || 0,
      chap: o.chap ? decodeURIComponent(o.chap) : '',
      kp: o.kp ? decodeURIComponent(o.kp) : '',
    };
    const q = qb.findById(bank, Number(o.id));
    if (!q) {
      this.q = null;
      this.setData({ missing: true });
      return;
    }
    this.ctxList = qb.listFor(bank, wx, String(VOL), this.ctx);
    this.show(q, false);
  },

  onShow() {
    if (!this.q) return;
    const vol = String(VOL);
    this.setData({
      fav: qb.isFav(wx, vol, this.q.id),
      wrong: qb.isWrong(wx, vol, this.q.id),
    });
  },

  show(q, isRandom) {
    if (!q) {
      this.q = null;
      this.setData({ missing: true });
      return;
    }
    this.q = q;
    const vol = String(VOL);
    qb.recordSeen(wx, vol, q.id);

    const keys = qb.answerKeys(q);
    const options = qb.optionsOf(q).map((o) => ({
      k: o.k,
      v: o.v,
      on: keys.indexOf(o.k) !== -1,
    }));
    const atoms = (q.syllabusAtoms || []).map((a) => ({ id: a.id, text: a.text }));

    let prevId = 0;
    let nextId = 0;
    if (!isRandom) {
      const list = this.ctxList || [];
      const idx = list.findIndex((x) => x.id === q.id);
      if (idx > 0) prevId = list[idx - 1].id;
      if (idx >= 0 && idx < list.length - 1) nextId = list[idx + 1].id;
    }
    this.prevId = prevId;
    this.nextId = nextId;

    this.setData({
      missing: false,
      q: {
        id: q.id,
        year: q.year,
        no: q.no,
        type: q.type,
        srcPaper: q.srcPaper || '',
        score: q.score,
        stem: q.stem,
        answer: q.answer,
        solution: q.solution,
        chapter: q.chapter,
        subject: q.subject,
        kp: q.kp,
        pending: !!q.pending,
      },
      options: options,
      atoms: atoms,
      fav: qb.isFav(wx, vol, q.id),
      wrong: qb.isWrong(wx, vol, q.id),
      showAns: false,
      showSol: false,
      hasPrev: !!prevId,
      hasNext: !!nextId,
      randomMode: !!isRandom,
    });
  },

  toggleAns() {
    this.setData({ showAns: !this.data.showAns });
  },

  toggleSol() {
    this.setData({ showSol: !this.data.showSol });
  },

  toggleFav() {
    if (!this.q) return;
    const r = qb.toggleFav(wx, String(VOL), this.q.id);
    this.setData({ fav: r.on });
    wx.showToast({ title: r.on ? '已收藏' : '已取消收藏', icon: 'none' });
  },

  toggleWrong() {
    if (!this.q) return;
    const r = qb.toggleWrong(wx, String(VOL), this.q.id);
    this.setData({ wrong: r.on });
    wx.showToast({ title: r.on ? '已记入错题本' : '已移出错题本', icon: 'none' });
  },

  goTo(id) {
    const q = contextQuery(this.ctx);
    const url = qb.pageOf(VOL, 'question') + '?id=' + id + (q ? '&' + q : '');
    wx.redirectTo({ url: url });
  },

  goPrev() {
    if (this.prevId) this.goTo(this.prevId);
  },

  goNext() {
    if (this.nextId) this.goTo(this.nextId);
  },

  goRandom() {
    wx.redirectTo({ url: qb.pageOf(VOL, 'question') + '?random=1' });
  },
});

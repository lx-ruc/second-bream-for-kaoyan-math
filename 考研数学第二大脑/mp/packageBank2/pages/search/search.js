/** 搜题：题干 / 选项 / 考点 / 章节 / 年份 / 题号，多关键词空格分隔，可按题型筛选。 */
const qb = require('../../../utils/qbank.js');
const bank = require('../../data/qbank.js');
const VOL = require('../../vol.js');

const MAX_ROWS = 100;

Page({
  data: {
    paperName: '',
    kw: '',
    types: [],
    type: '全部',
    searched: false,
    rows: [],
    total: 0,
    shown: 0,
    more: false,
  },

  onLoad() {
    const st = qb.stats(bank);
    this.setData({
      paperName: qb.paperOf(VOL).n,
      types: ['全部'].concat(st.types),
    });
  },

  onKw(e) {
    const kw = (e && e.detail && e.detail.value) || '';
    this.setData({ kw: kw });
    this.run();
  },

  pickType(e) {
    const t = String(e.currentTarget.dataset.t || '全部');
    this.setData({ type: t });
    this.run();
  },

  clear() {
    this.setData({ kw: '' });
    this.run();
  },

  run() {
    const kw = String(this.data.kw || '').trim();
    const type = this.data.type || '全部';
    if (!kw && type === '全部') {
      this.setData({ searched: false, rows: [], total: 0, shown: 0, more: false });
      return;
    }
    const hit = qb.search(bank, { kw: kw, type: type });
    const rows = hit.slice(0, MAX_ROWS).map((q) => qb.toRow(q, 70));
    this.setData({
      searched: true,
      rows: rows,
      total: hit.length,
      shown: rows.length,
      more: hit.length > rows.length,
    });
  },

  goQuestion(e) {
    const id = Number(e.currentTarget.dataset.id);
    if (!id) return;
    wx.navigateTo({ url: qb.pageOf(VOL, 'question') + '?id=' + id });
  },
});

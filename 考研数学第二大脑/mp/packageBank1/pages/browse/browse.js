/** 按章节 → 考点浏览（折叠目录）。点考点进题目列表。 */
const qb = require('../../../utils/qbank.js');
const bank = require('../../data/qbank.js');
const VOL = require('../../vol.js');

Page({
  data: {
    paperName: '',
    totalQ: 0,
    chapterCount: 0,
    kpCount: 0,
    openId: '',
    chapters: [],
  },

  onLoad() {
    const st = qb.stats(bank);
    const chapters = qb.chapters(bank).map((ch) => Object.assign({}, ch, { open: false }));
    this.setData({
      paperName: qb.paperOf(VOL).n,
      totalQ: st.questions,
      chapterCount: st.chapters,
      kpCount: st.kps,
      chapters: chapters,
    });
  },

  toggleChap(e) {
    const id = String(e.currentTarget.dataset.id || '');
    if (!id) return;
    const openId = this.data.openId === id ? '' : id;
    const chapters = this.data.chapters.map((ch) =>
      Object.assign({}, ch, { open: ch.chapterId === openId })
    );
    this.setData({ openId: openId, chapters: chapters });
  },

  goKp(e) {
    const chap = String(e.currentTarget.dataset.chap || '');
    const kp = String(e.currentTarget.dataset.kp || '');
    if (!chap || !kp) return;
    wx.navigateTo({
      url: qb.pageOf(VOL, 'list') +
        '?mode=kp&chap=' + encodeURIComponent(chap) +
        '&kp=' + encodeURIComponent(kp),
    });
  },
});

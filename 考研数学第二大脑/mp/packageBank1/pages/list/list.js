/**
 * 题目列表：按年份整卷 / 某考点 / 收藏 / 错题本 / 学习记录 共用。
 * 参数：?mode=year|kp|fav|wrong|seen，kp 模式另带 chap、kp，year 模式带 year。
 */
const qb = require('../../../utils/qbank.js');
const bank = require('../../data/qbank.js');
const VOL = require('../../vol.js');

const MAX_ROWS = 200;

function queryOf(ctx) {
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
    kicker: '',
    title: '',
    sub: '',
    emptyText: '',
    rows: [],
    total: 0,
    shown: 0,
    more: false,
  },

  onLoad(options) {
    qb.migrateLegacy(wx, bank, String(VOL));
    const o = options || {};
    const modes = ['year', 'kp', 'fav', 'wrong', 'seen'];
    this.ctx = {
      mode: modes.indexOf(o.mode) !== -1 ? o.mode : 'year',
      year: Number(o.year) || 0,
      chap: o.chap ? decodeURIComponent(o.chap) : '',
      kp: o.kp ? decodeURIComponent(o.kp) : '',
    };
    this.refresh();
  },

  onShow() {
    if (this.ctx) this.refresh();
  },

  refresh() {
    const ctx = this.ctx;
    const paperName = qb.paperOf(VOL).n;
    let kicker = '';
    let title = '';
    let sub = '';
    let emptyText = '';

    if (ctx.mode === 'year') {
      kicker = paperName + ' · 整卷';
      title = ctx.year + ' 年真题';
      sub = '按题号顺序排列，点开看题干、答案与解析。';
      emptyText = '这一年的题目暂时没有收录。';
    } else if (ctx.mode === 'kp') {
      kicker = paperName + ' · 按考点刷题';
      let found = null;
      let chapter = null;
      for (const ch of bank.chapters) {
        for (const k of ch.kps) {
          if (ch.chapterId === ctx.chap && k.kpId === ctx.kp) {
            chapter = ch;
            found = k;
          }
        }
      }
      if (found && chapter) {
        title = found.kp;
        sub = chapter.chapter + ' · 按年份倒序排列';
      } else {
        title = '未找到考点';
        sub = '';
      }
      emptyText = '这个考点下暂时没有收录题目。';
    } else if (ctx.mode === 'fav') {
      kicker = paperName + ' · 个人题库';
      title = '我的收藏';
      sub = '在本机保存的收藏题目，最近收藏的在前。';
      emptyText = '还没有收藏题目。在题目页点「收藏」就会出现在这里。';
    } else if (ctx.mode === 'wrong') {
      kicker = paperName + ' · 个人题库';
      title = '错题本';
      sub = '在本机保存的错题，最近加入的在前。';
      emptyText = '错题本还是空的。在题目页点「记入错题本」就会出现在这里。';
    } else {
      kicker = paperName + ' · 个人题库';
      title = '学习记录';
      sub = '最近看过的题目，最多保留 ' + qb.SEEN_MAX + ' 条。';
      emptyText = '还没有学习记录。打开任意一道题就会记在这里。';
    }

    const list = qb.listFor(bank, wx, String(VOL), ctx);
    const rows = list.slice(0, MAX_ROWS).map((q) => {
      const row = qb.toRow(q, 72);
      return Object.assign({}, row, {
        chapter: row.chapter,
        kp: row.kp,
        time: q && q.seenAt ? qb.formatTime(q.seenAt) : '',
      });
    });

    this.setData({
      kicker: kicker,
      title: title,
      sub: sub,
      emptyText: emptyText,
      rows: rows,
      total: list.length,
      shown: rows.length,
      more: list.length > rows.length,
    });
  },

  goQuestion(e) {
    const id = Number(e.currentTarget.dataset.id);
    if (!id) return;
    wx.navigateTo({
      url: qb.pageOf(VOL, 'question') + '?id=' + id + '&' + queryOf(this.ctx),
    });
  },
});

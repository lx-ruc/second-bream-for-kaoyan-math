/**
 * 40 年真题库的展示层：把 data/decade.js 的聚合数变成页面能直接用的行。
 *
 * 这一层刻意只做「年份 / 题量 / 卷别」。逐考点统计在 utils/engine.js，
 * 它读两份语料：data/kp.js（2009-2026 原题标注）和 data/kp-archive.js（1987-2008 题面判定）。
 * 两份不要在这里合并，也不要拿一边去校准另一边——可信度不一样。
 *
 * 不画逐年柱状图：每年题量被试卷结构钉死在 18-24 题之间（2009-2020 每年 23 题 ×3 卷，
 * 2021 起 22 题 ×3 卷），40 根柱会是一堵几乎等高的墙，看着有信息其实没有。
 * 真正要传达的是「哪一段有逐题考点标注」，所以画成两段时间轴。
 */
const D = require('../data/decade.js');

const VOL_KEYS = ['1', '2', '3'];

/** 某一卷的逐年题量区间，用来一句话交代题量为什么是平的 */
function yearRange(vol) {
  let min = 0;
  let max = 0;
  D.years.forEach(function (r) {
    const n = r.p[vol] || 0;
    if (!min || n < min) min = n;
    if (n > max) max = n;
  });
  return { min: min, max: max, flat: min === max };
}

/** 头部一句事实：年份跨度、总题数、题次 */
function headline() {
  return {
    from: D.meta.from,
    to: D.meta.to,
    span: D.meta.span,
    questions: D.all.questions,
    seats: D.all.seats,
    labeledFrom: D.meta.labeledFrom,
    archiveYears: D.archive.spanYears,
    archiveQuestions: D.archive.questions,
    mainYears: D.main.spanYears,
    mainQuestions: D.main.questions,
    mainSeats: D.main.seats,
    arcLabeled: require('../data/kp-archive.js').meta.labeled,
    arcUnlabeled: require('../data/kp-archive.js').meta.unlabeled,
    note: D.meta.note,
  };
}

/**
 * 两段时间轴：未标注段 / 标注段，宽度按年数占比。
 * 段宽用整数百分比，因为 wxss 内联样式里要拼 %；四舍五入误差并到后一段，保证合计 100。
 */
function timeline() {
  const span = D.meta.span;
  if (!span) return null;
  const a = Math.round(D.archive.spanYears / span * 100);
  return {
    archivePct: a,
    mainPct: 100 - a,
    archiveFrom: D.meta.from,
    archiveTo: D.meta.labeledFrom - 1,
    mainFrom: D.meta.labeledFrom,
    mainTo: D.meta.to,
    archiveYears: D.archive.spanYears,
    mainYears: D.main.spanYears,
  };
}

/** 某一卷在 40 年里的总题次（各卷分开算，不等于三卷合计） */
function volTotal(vol) {
  if (VOL_KEYS.indexOf(vol) < 0) return 0;
  return D.all.papers[vol] || 0;
}

module.exports = {
  DATA: D,
  yearRange: yearRange,
  headline: headline,
  timeline: timeline,
  volTotal: volTotal,
};

#!/usr/bin/env node
/**
 * 生成 data/decade.js —— 1987-2026 共 40 年真题库的逐年（逐卷）题量。
 *
 * 跑法：node scripts/build-decade.js
 *
 * 为什么要单独一份：
 *   考点页的逐考点统计来自 data/kp.js（2009-2026，1224 道题次；真题考点树 2026-12-14 扩到 100 条，其中 92 条有 2009+ 出场）。
 *   1987-2008 那 22 年只有 data/external/all_questions.json，
 *   它的考点字段是**大纲条目**（123 条），不是真题考点——两棵树不能混算。
 *   所以这 22 年只能贡献「题量 / 年份」这一层事实，不能贡献「某考点考了几次」。
 *   这份数据存在的意义就是把这条边界摆到界面上，而不是假装 40 年都有考点标注。
 *
 * 数据源（仓库顶层 data/external/，可用 EKB_ALL_QUESTIONS 覆盖）：
 *   ../../../data/external/all_questions.json
 *
 * 已核对：2009-2026 部分与 data/kp.js 的出场坐标 (卷, 年, 题号) 逐条对得上，
 *   1224 / 1224 全命中，两份语料确实是同一批题。
 */
'use strict';

const fs = require('fs');
const path = require('path');

const HERE = __dirname;
const OUT = path.join(HERE, '..', 'data', 'decade.js');
const SRC = process.env.EKB_ALL_QUESTIONS ||
  path.join(HERE, '..', '..', '..', 'data', 'external', 'all_questions.json');

const PAPER_KEY = { 数学一: '1', 数学二: '2', 数学三: '3' };
const LABELED_FROM = 2009; // 逐题考点标注从这一年才开始
const TYPE_KEYS = ['选择题', '填空题', '解答题', '证明题', '判断题'];

function fail(msg) {
  console.error('✗ ' + msg);
  process.exit(1);
}

if (!fs.existsSync(SRC)) fail('找不到数据源 ' + SRC + '\n  可用 EKB_ALL_QUESTIONS=<path> 指定');

const raw = JSON.parse(fs.readFileSync(SRC, 'utf8'));
if (!Array.isArray(raw) || !raw.length) fail('数据源不是非空数组');

// ---- 逐卷归集。一题多卷时各卷各记一次，所以「题次」会大于「题数」----
const byYear = {};
for (const q of raw) {
  const y = Number(q.year);
  if (!Number.isFinite(y)) fail('出现非法年份: ' + JSON.stringify(q.year));
  const row = byYear[y] || (byYear[y] = { y: y, n: 0, p: {}, t: {} });
  row.n += 1;
  const papers = q.papers || [];
  if (!papers.length) fail(y + ' 年有题没有 papers 字段: ' + q.id);
  for (const p of papers) {
    const k = PAPER_KEY[p];
    if (!k) fail(y + ' 年出现未知卷别「' + p + '」，本脚本只认数学一/二/三');
    row.p[k] = (row.p[k] || 0) + 1;
  }
  const t = q.type || '未标注';
  row.t[t] = (row.t[t] || 0) + 1;
}

const ys = Object.keys(byYear).map(Number).sort(function (a, b) { return a - b; });
const from = ys[0];
const to = ys[ys.length - 1];
// 年份必须连续：中间缺年说明抓取漏了，宁可报错也不要画出有洞的年份轴
for (let y = from; y <= to; y++) if (!byYear[y]) fail('年份不连续，缺 ' + y);

const years = ys.map(function (y) {
  const r = byYear[y];
  const t = {};
  TYPE_KEYS.forEach(function (k) { if (r.t[k]) t[k] = r.t[k]; });
  return { y: y, n: r.n, p: r.p, t: t, labeled: y >= LABELED_FROM };
});

// ---- 两个区间的汇总，界面上要分开说 ----
function sum(list, pred) {
  const out = { years: 0, questions: 0, seats: 0, papers: { '1': 0, '2': 0, '3': 0 } };
  list.filter(pred).forEach(function (r) {
    out.years += 1;
    out.questions += r.n;
    let seats = 0;
    Object.keys(r.p).forEach(function (k) {
      out.papers[k] += r.p[k];
      seats += r.p[k];
    });
    out.seats += seats;
  });
  return out;
}

const archive = sum(years, function (r) { return !r.labeled; });
const main = sum(years, function (r) { return r.labeled; });
const all = sum(years, function () { return true; });
archive.spanYears = archive.years;
main.spanYears = main.years;
all.spanYears = all.years;

const out = {
  meta: {
    from: from,
    to: to,
    span: years.length,
    labeledFrom: LABELED_FROM,
    source: 'data/external/all_questions.json',
    // 1987-2008 段现在也有逐题考点，但来源不同：原题标注 vs 题面判定。
    // 界面上必须把这个差别写出来，不能让两种可信度的数字混成一个。
    note: '逐题考点标注自 ' + LABELED_FROM + ' 年起（原题标注）；之前 ' + archive.spanYears +
      ' 年是按题面逐题判定补的，可信度弱一档；原先判不出的题已补考点归位，全段可统计。',
  },
  all: all,
  archive: archive,
  main: main,
  years: years,
};

// 题次 = 各卷题量之和；一题多卷（数二与数一偶尔共用同一道）时会大于题数
['all', 'archive', 'main'].forEach(function (k) {
  if (out[k].seats < out[k].questions) fail(k + ' 的题次小于题数，归集有误');
});

const header = '/**\n' +
  ' * 1987-2026 真题库逐年题量。由 scripts/build-decade.js 生成，请勿手改。\n' +
  ' * 只提供「年份 / 题量 / 卷别」这一层；逐考点统计在 data/kp.js（2009 起）。\n' +
  ' */\n';

fs.writeFileSync(OUT, header + 'module.exports = ' + JSON.stringify(out) + ';\n', 'utf8');

const kb = (fs.statSync(OUT).size / 1024).toFixed(1);
console.log('✓ data/decade.js  ' + from + '-' + to + '（' + years.length + ' 年）  ' +
  out.all.questions + ' 题 / ' + out.all.seats + ' 题次  ' + kb + ' KB');
console.log('  标注区间 ' + LABELED_FROM + '-' + to + '：' + main.questions + ' 题 / ' + main.seats + ' 题次');
console.log('  判定补标 ' + from + '-' + (LABELED_FROM - 1) + '：' + archive.questions + ' 题 / ' + archive.seats + ' 题次');

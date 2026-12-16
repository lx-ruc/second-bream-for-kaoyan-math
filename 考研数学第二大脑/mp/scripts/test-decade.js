/**
 * 40 年真题库（1987-2026）数据与考点页接线回归。
 * 跑法：node scripts/test-decade.js
 *
 * 关键断言是那条跨语料对账：data/decade.js 里 2009-2026 的题次必须等于
 * data/kp.js 的出场记录数（1224）。两者来自不同目录的两份数据，
 * 一旦哪天有人重跑 ingest 改了年份或卷别，这条会对不上，必须当场失败。
 */
const fs = require('fs');
const path = require('path');

let pass = 0, fail = 0;
const ok = (name, cond, extra) => {
  if (cond) { pass++; console.log('  ✓ ' + name); }
  else { fail++; console.log('  ✗ ' + name + (extra ? '  [' + extra + ']' : '')); }
};

/* ---------------- wx mock（先于任何业务 require） ---------------- */
const storage = {};
const navs = [];
global.wx = {
  getStorageSync: (k) => (k in storage ? storage[k] : ''),
  setStorageSync: (k, v) => { storage[k] = v; },
  removeStorageSync: (k) => { delete storage[k]; },
  showToast: () => {},
  navigateTo: (o) => { navs.push(o.url); },
};

const ROOT = path.resolve(__dirname, '..');
const D = require(path.join(ROOT, 'data', 'decade.js'));
const DEC = require(path.join(ROOT, 'utils', 'decade.js'));
const K = require(path.join(ROOT, 'data', 'kp.js'));

function loadPage(rel) {
  let page = null;
  global.Page = (cfg) => { page = cfg; };
  const key = path.join(ROOT, 'pages', rel);
  delete require.cache[require.resolve(key)];
  require(key);
  page.setData = function (patch) { Object.assign(this.data, patch); };
  return page;
}

console.log('\n--- 1. 年份轴：连续、边界正确 ---');
{
  const ys = D.years.map((r) => r.y);
  ok('从 1987 到 2026 共 40 年', D.meta.from === 1987 && D.meta.to === 2026 && ys.length === 40);
  ok('年份连续无缺', ys.every((y, i) => i === 0 || y === ys[i - 1] + 1));
  ok('标注边界是 2009：之前 false 之后 true',
    ys.every((y, i) => D.years[i].labeled === (y >= 2009)));
  ok('分界前是 22 年、分界后是 18 年', D.archive.spanYears === 22 && D.main.spanYears === 18);
  ok('缺数据的年份为 0 题（本库没有这种年份，但字段要存在）',
    D.years.every((r) => typeof r.n === 'number' && r.n > 0));
}

console.log('\n--- 2. 跨语料对账：2009-2026 必须和真题库逐条对齐 ---');
{
  const mpSeats = K.nodes.reduce((s, n) => s + n.qs.length, 0);
  ok('data/kp.js 出场记录 1224 条', mpSeats === 1224, String(mpSeats));
  ok('decade.js 2009-2026 题次等于 kp.js 出场数', D.main.seats === mpSeats,
    D.main.seats + ' vs ' + mpSeats);

  // 逐年的卷别题量也要对得上：2009-2020 每年 69 题次，2021 起 66（题改：23 题 → 22 题）
  const late = D.years.filter((r) => r.y <= 2020 && r.labeled);
  const recent = D.years.filter((r) => r.y >= 2021);
  const seatsOf = (r) => Object.keys(r.p).reduce((s, k) => s + r.p[k], 0);
  ok('2009-2020 每年 69 题次（23 题 × 3 卷）', late.every((r) => seatsOf(r) === 69),
    late.map(seatsOf).join(','));
  ok('2021 起每年 66 题次（22 题 × 3 卷，题型改革）', recent.every((r) => seatsOf(r) === 66),
    recent.map(seatsOf).join(','));
}

console.log('\n--- 3. 汇总守恒 ---');
{
  ok('全库 2185 题 / 2646 题次且两者自洽',
    D.all.questions === 2185 && D.all.seats === 2646);
  ok('标注区间 + 未标注区间 = 全库（题数与题次都要相等）',
    D.main.questions + D.archive.questions === D.all.questions &&
    D.main.seats + D.archive.seats === D.all.seats);
  ok('三卷题次之和 = 全库题次',
    ['1', '2', '3'].reduce((s, k) => s + D.all.papers[k], 0) === D.all.seats);
  ok('每卷题次都大于 0（三卷都有 40 年数据）',
    ['1', '2', '3'].every((k) => D.all.papers[k] > 0));
  ok('数二 1987-2008 每年都有题（早年也考数二）',
    D.years.filter((r) => !r.labeled).every((r) => (r.p['2'] || 0) > 0));
}

console.log('\n--- 4. 展示层 utils/decade.js ---');
{
  const range = DEC.yearRange('1');
  ok('逐年题量区间取到真实最小/最大值', range.min > 0 && range.max > range.min,
    range.min + '-' + range.max);
  ok('题量区间不超过一场考试的题数（≤ 24）', range.max <= 24);

  const h = DEC.headline();
  ok('头部事实齐备', h.from === 1987 && h.to === 2026 && h.span === 40 &&
    h.questions === 2185 && h.labeledFrom === 2009 &&
    h.archiveQuestions === 1273 && h.mainQuestions === 912);
  // 口径变了：1987-2008 段不再是「只有大纲条目」，而是题面逐题判定补上的
  ok('头部说明写明 1987-2008 段是题面判定来的、不是原题标注',
    /判定/.test(h.note) && /2009/.test(h.note));
  ok('头部带出 archive 段判出题数（三轮补项后 1273/1273 全判）',
    h.arcLabeled === 1273 && h.arcUnlabeled === 0, h.arcLabeled + '/' + h.archiveQuestions);

  const tl = DEC.timeline();
  ok('两段时间轴宽度合计 100%', tl.archivePct + tl.mainPct === 100,
    tl.archivePct + '+' + tl.mainPct);
  ok('未标注段占 22/40 = 55%', tl.archivePct === 55, String(tl.archivePct));
  ok('两段年份首尾相接不断档',
    tl.archiveFrom === 1987 && tl.archiveTo === 2008 &&
    tl.mainFrom === 2009 && tl.mainTo === 2026);
  ok('两段年数相加 = 40', tl.archiveYears + tl.mainYears === 40);

  ok('分卷总题次：数一+数二+数三 = 全库题次',
    DEC.volTotal('1') + DEC.volTotal('2') + DEC.volTotal('3') === D.all.seats);
  ok('非法卷别返回 0 而不是崩', DEC.volTotal('9') === 0 && DEC.volTotal(undefined) === 0);
}

console.log('\n--- 5. 考点页接线 ---');
{
  const map = loadPage('map/map.js');
  map.onShow();
  ok('onShow 带出 40 年区块数据', !!map.data.decade && !!map.data.decadeLine);
  ok('区块默认收起（不抢考点列表的位置）', map.data.decadeOpen === false);
  ok('本卷题次与当前卷一致', map.data.decadeVolSeats === DEC.volTotal('1'),
    String(map.data.decadeVolSeats));

  map.toggleDecade();
  ok('点开后 decadeOpen 为 true', map.data.decadeOpen === true);
  map.toggleDecade();
  ok('再点收起', map.data.decadeOpen === false);

  map.onVol({ currentTarget: { dataset: { v: '2' } } });
  ok('切到数二后题次跟着换卷',
    map.data.vol === '2' && map.data.decadeVolSeats === DEC.volTotal('2'));
  ok('切卷后时间轴不变（1987-2009 是全局事实，不随卷别变）',
    map.data.decadeLine.archivePct === 55);

  const wxml = fs.readFileSync(path.join(ROOT, 'pages', 'map', 'map.wxml'), 'utf8');
  ok('页面写明浅色段是判定来的、可信度弱一档',
    /可信度弱一档/.test(wxml) && /\{\{decade\.arcLabeled\}\}/.test(wxml));
  ok('40 年区块在考点列表之前（先给边界，再看结论）',
    wxml.indexOf('dcd-line') < wxml.indexOf('wx:for="{{list}}"'));
  ok('没有画逐年柱状图（题量本来就平，画了是假信号）',
    wxml.indexOf('dcd-bars') < 0 && wxml.indexOf('decadeBars') < 0);
}

console.log('\n结果: ' + pass + ' 通过, ' + fail + ' 失败');
process.exit(fail ? 1 : 0);

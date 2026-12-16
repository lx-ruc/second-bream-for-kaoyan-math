/**
 * 公式分包页面冒烟。跑法：node scripts/test-formula-page.js
 *
 * 不进微信开发者工具也能抓到的：页面 JS 在真实数据上跑不跑得起来、
 * 三个模式的 setData 产物对不对、自评是否写盘、切卷是否重算。
 * 抓不到的：WXML 渲染、图片显示、真机交互 —— 那些只能进开发者工具验。
 */
const path = require('path');

let pass = 0;
let fail = 0;
const ok = (name, cond, extra) => {
  if (cond) { pass += 1; console.log('  ✓ ' + name); }
  else { fail += 1; console.log('  ✗ ' + name + (extra ? '  [' + extra + ']' : '')); }
};

/* ---------------- wx mock ---------------- */
const storage = {};
const navs = [];
const toasts = [];
global.wx = {
  getStorageSync: (k) => (k in storage ? storage[k] : ''),
  setStorageSync: (k, v) => { storage[k] = v; },
  removeStorageSync: (k) => { delete storage[k]; },
  showToast: (o) => { toasts.push(o && o.title); },
  navigateTo: (o) => { navs.push(o.url); },
};

let cfg = null;
global.Page = (c) => { cfg = c; };

require(path.resolve(__dirname, '..', 'packageFormula/pages/deck/deck.js'));

function instance() {
  const page = Object.assign({}, cfg);
  page.data = JSON.parse(JSON.stringify(cfg.data));
  page.setData = (patch) => { Object.assign(page.data, patch); };
  return page;
}

const PROG = require(path.resolve(__dirname, '..', 'utils/formulaProgress.js'));
const PAPER = require(path.resolve(__dirname, '..', 'utils/formulaPaper.js'));

console.log('页面 · 首次进入');
{
  delete storage['ekb.paper'];
  delete storage['ekb.vol'];
  const p = instance();
  p.onLoad();
  ok('无任何卷别记录时进选择态', p.data.picking === true);
}

console.log('页面 · 继承考点页卷别');
{
  storage['ekb.vol'] = '2';
  delete storage['ekb.paper'];
  const p = instance();
  p.onLoad();
  p.onShow();
  ok('从 ekb.vol 继承数学二', p.data.paper === '2' && p.data.picking === false, p.data.paper);
  ok('不写回 ekb.vol', storage['ekb.vol'] === '2');
  ok('本卷条目数 = 212', p.data.total === 212, String(p.data.total));
  ok('分组只剩高数与线代', p.data.groups.map((g) => g.part).join('/') === '高等数学/线性代数',
    p.data.groups.map((g) => g.part).join('/'));
  ok('章数与 paperChapters 一致', p.data.groups.reduce((n, g) => n + g.chapters.length, 0) === 11,
    String(p.data.groups.reduce((n, g) => n + g.chapters.length, 0)));
}

console.log('页面 · 选卷');
{
  const p = instance();
  p.pickPaper({ currentTarget: { dataset: { k: '3' } } });
  ok('选数学三写 ekb.paper', storage['ekb.paper'] === '3');
  ok('数学三条目数 = 338', p.data.total === 338, String(p.data.total));
  ok('数学三有概率部分', p.data.groups.some((g) => g.part === '概率论与数理统计'));
  const parts = p.data.groups.find((g) => g.part === '概率论与数理统计').chapters.map((c) => c.chapter);
  ok('概率章序按 paperChapters（三在前）',
    parts[2].startsWith('三、') && parts[parts.length - 1].startsWith('七、'), parts.join('|'));
  const est = p.data.groups.find((g) => g.part === '概率论与数理统计').chapters
    .find((c) => c.chapter === '七、参数估计');
  ok('数三参数估计 3 条', est && est.count === 3, est && String(est.count));
}

console.log('页面 · 看其它卷');
{
  const p = instance();
  p.pickPaper({ currentTarget: { dataset: { k: '2' } } });
  p.toggleOther();
  ok('开启后出现概率部分', p.data.groups.some((g) => g.part === '概率论与数理统计'));
  const flat = p.data.groups.flatMap((g) => g.chapters).flatMap((c) => c.entries);
  ok('总数回到全部 512', p.data.total === 512, String(p.data.total));
  ok('非本卷条目带卷别标记', flat.some((e) => e.paperLabel === '数一'));
  p.toggleOther();
  ok('关闭后回到 212', p.data.total === 212, String(p.data.total));
}

console.log('页面 · 搜索');
{
  const p = instance();
  p.pickPaper({ currentTarget: { dataset: { k: '1' } } });
  p.onKw({ detail: { value: '洛必达' } });
  const hits = p.data.groups.flatMap((g) => g.chapters).flatMap((c) => c.entries);
  ok('搜索命中标题或注解', hits.length > 0 && hits.every((e) => e.title.includes('洛必达') || e.note.includes('洛必达')),
    String(hits.length));
  ok('命中里包含那条公式本身', hits.some((e) => e.title === '洛必达法则'));
  ok('命中章节自动展开', p.data.groups[0].chapters[0].open === true);
  p.onKw({ detail: { value: '不存在的词zzz' } });
  ok('无命中给空态', p.data.groups.length === 0 && p.data.total === 0);
}

console.log('页面 · 背记（翻卡）');
{
  delete storage[PROG.KEY];
  const p = instance();
  p.pickPaper({ currentTarget: { dataset: { k: '2' } } });
  p.setMode({ currentTarget: { dataset: { m: 'review' } } });
  ok('新用户队列 = 全部 212 张新卡', p.data.queue.length === 212 && p.data.stats.fresh === 212, String(p.data.queue.length));
  ok('第一张展示标题不给答案', p.data.current && p.data.flipped === false);

  p.toggleFlip();
  ok('翻面后可见', p.data.flipped === true);
  p.toggleFlip();
  ok('再点翻回正面', p.data.flipped === false);
  p.toggleFlip();

  const firstId = p.data.current.id;
  p.grade({ currentTarget: { dataset: { k: 'known' } } });
  const rec = storage[PROG.KEY][firstId];
  ok('自评写入 ekb.formulas.v1', rec && rec.level === 1 && !!rec.due, JSON.stringify(rec));
  ok('自动进入下一张且回到正面', p.data.current.id !== firstId && p.data.flipped === false);

  ok('未污染其它存储键', !storage['ekb.records.v1'] && !storage['ekb.cards.v1']);
}

console.log('页面 · 快翻');
{
  const p = instance();
  p.pickPaper({ currentTarget: { dataset: { k: '2' } } });
  const before = JSON.stringify(storage[PROG.KEY] || {});
  p.setMode({ currentTarget: { dataset: { m: 'quick' } } });
  ok('快翻列表 = 212', p.data.quickOrder.length === 212, String(p.data.quickOrder.length));
  p.quickNext();
  p.quickNext();
  ok('翻页推进', p.data.quickIndex === 2);
  p.quickPrev();
  ok('可回退', p.data.quickIndex === 1);
  p.toggleShuffle();
  ok('洗牌后仍全量', p.data.shuffle === true && p.data.quickOrder.length === 212);
  ok('快翻不改进度', JSON.stringify(storage[PROG.KEY] || {}) === before);

  const idx = p.data.quickIndex;
  p.onTouchStart({ touches: [{ clientX: 300, clientY: 400 }] });
  p.onTouchEnd({ changedTouches: [{ clientX: 180, clientY: 410 }] });
  const afterSwipe = p.data.quickIndex;
  ok('左滑翻下一张', afterSwipe === Math.min(idx + 1, 211), `${idx} → ${afterSwipe}`);

  p.onTouchStart({ touches: [{ clientX: 180, clientY: 400 }] });
  p.onTouchEnd({ changedTouches: [{ clientX: 300, clientY: 400 }] });
  ok('右滑回上一张', p.data.quickIndex === afterSwipe - 1 || afterSwipe === 0);

  p.onTouchStart({ touches: [{ clientX: 300, clientY: 300 }] });
  p.onTouchEnd({ changedTouches: [{ clientX: 290, clientY: 500 }] });
  ok('纵向滑动不翻页', p.data.quickIndex === (afterSwipe === 0 ? 0 : afterSwipe - 1));
}

console.log('页面 · 图片路径');
{
  const p = instance();
  p.pickPaper({ currentTarget: { dataset: { k: '1' } } });
  const first = p.data.groups[0].chapters[0];
  first.open = true;
  const e = first.entries[0];
  ok('图片指向分包内本地文件', e.img === `/packageFormula/images/${e.id}.png`, e.img);
}

console.log('');
console.log(`${pass} 通过, ${fail} 失败`);
process.exit(fail ? 1 : 0);

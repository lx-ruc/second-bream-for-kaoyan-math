/**
 * 题库三卷分包页面冒烟。跑法：node scripts/test-bank-pages.js
 * 覆盖首页（参考档案室布局的数据与跳转）、章节浏览、题目列表、题目详情、搜索，
 * 以及主包入口与三卷模板一致性。抓不到 WXML/真机渲染。
 */
const fs = require('fs');
const path = require('path');

let pass = 0;
let fail = 0;
const ok = (name, cond, extra) => {
  if (cond) { pass += 1; console.log('  ✓ ' + name); }
  else { fail += 1; console.log('  ✗ ' + name + (extra ? '  [' + extra + ']' : '')); }
};

const ROOT = path.resolve(__dirname, '..');

/* ---------------- wx mock ---------------- */
const storage = {};
const navs = [];
const redirects = [];
const toasts = [];
global.wx = {
  getStorageSync: (k) => (k in storage ? storage[k] : ''),
  setStorageSync: (k, v) => { storage[k] = v; },
  removeStorageSync: (k) => { delete storage[k]; },
  showToast: (o) => { toasts.push(o && o.title); },
  navigateTo: (o) => { navs.push(o.url); },
  redirectTo: (o) => { redirects.push(o.url); },
  getFileSystemManager: () => ({}),
  env: { USER_DATA_PATH: '/tmp' },
};

function reset() {
  for (const k of Object.keys(storage)) delete storage[k];
  // 默认模拟「已迁移过旧题号」的用户；迁移本身在 test-qbank.js 单独测
  storage[qb.MIGRATED_KEY] = { '1': true, '2': true, '3': true };
  navs.length = 0;
  redirects.length = 0;
  toasts.length = 0;
}

let lastCfg = null;
global.Page = (c) => { lastCfg = c; };

function loadPage(rel) {
  const full = path.join(ROOT, rel);
  delete require.cache[require.resolve(full)];
  lastCfg = null;
  require(full);
  if (!lastCfg) throw new Error('Page() 未调用: ' + rel);
  return lastCfg;
}

function open(rel, options) {
  const cfg = loadPage(rel);
  const page = Object.assign({}, cfg);
  page.data = JSON.parse(JSON.stringify(cfg.data));
  page.setData = (patch) => { page.data = Object.assign({}, page.data, patch); };
  if (typeof page.onLoad === 'function') page.onLoad(options || {});
  return page;
}

const P = (v, page) => 'packageBank' + v + '/pages/' + page + '/' + page + '.js';
const qb = require(path.join(ROOT, 'utils/qbank.js'));
const bank1 = require(path.join(ROOT, 'packageBank1/data/qbank.js'));
const bank2 = require(path.join(ROOT, 'packageBank2/data/qbank.js'));
const bank3 = require(path.join(ROOT, 'packageBank3/data/qbank.js'));

const y24 = qb.byYear(bank1, 2024);
const ch0 = bank1.chapters[0];
const kp0 = ch0.kps[0];

console.log('首页 · 数学一');
{
  reset();
  const p = open(P(1, 'home'), {});
  ok('卷别为数学一', p.data.vol === '1' && p.data.paperName === '数学一');
  ok('提供三卷切换', p.data.papers.length === 3 && p.data.papers[0].n === '数学一');
  ok('英雄区统计：939 题 / 41 年 / 22 章 / 73 考点',
    p.data.stats.questions === 939 && p.data.stats.span === 41 && p.data.stats.chapters === 22 && p.data.stats.kps === 73,
    JSON.stringify(p.data.stats));
  ok('英雄区年份范围', p.data.stats.from === 1987 && p.data.stats.to === 2027);
  ok('年份书架 41 本，2027 在前', p.data.years.length === 41 && p.data.years[0].y === 2027 && p.data.years[0].n > 0);
  ok('书籍色调循环 0–5', p.data.years.every((y) => y.tone >= 0 && y.tone <= 5));
  p.onShow();
  ok('初始个人计数为 0', p.data.favCount === 0 && p.data.wrongCount === 0 && p.data.seenCount === 0);

  navs.length = 0;
  p.goBrowse();
  ok('入口：按章节考点', navs[0] === '/packageBank1/pages/browse/browse', navs[0]);
  p.goSearch();
  ok('入口：搜索', navs[1] === '/packageBank1/pages/search/search', navs[1]);
  p.goRandom();
  ok('入口：随机抽题', navs[2] === '/packageBank1/pages/question/question?random=1', navs[2]);
  p.goList({ currentTarget: { dataset: { mode: 'fav' } } });
  ok('入口：收藏', navs[3] === '/packageBank1/pages/list/list?mode=fav', navs[3]);
  p.goList({ currentTarget: { dataset: { mode: 'wrong' } } });
  ok('入口：错题本', navs[4] === '/packageBank1/pages/list/list?mode=wrong', navs[4]);
  p.goList({ currentTarget: { dataset: { mode: 'seen' } } });
  ok('入口：学习记录', navs[5] === '/packageBank1/pages/list/list?mode=seen', navs[5]);
  p.goList({ currentTarget: { dataset: { mode: 'bad' } } });
  ok('非法入口不跳转', navs.length === 6);
  p.goYear({ currentTarget: { dataset: { y: 2024 } } });
  ok('点年份书进整卷列表', navs[6] === '/packageBank1/pages/list/list?mode=year&year=2024', navs[6]);
  p.goYear({ currentTarget: { dataset: { y: 0 } } });
  ok('非法年份不跳转', navs.length === 7);

  redirects.length = 0;
  p.switchVol({ currentTarget: { dataset: { k: '2' } } });
  ok('切到数学二写存储并跳对数二首页', storage[qb.VOL_KEY] === '2' && redirects[0] === '/packageBank2/pages/home/home', redirects[0]);
  p.switchVol({ currentTarget: { dataset: { k: '2' } } });
  ok('重复切同一卷不跳', redirects.length === 1);

  reset();
  qb.toggleFav(global.wx, '1', y24[0].id);
  qb.toggleWrong(global.wx, '1', y24[1].id);
  qb.recordSeen(global.wx, '1', y24[0].id, 1000);
  p.onShow();
  ok('首页个人计数跟随本机记录', p.data.favCount === 1 && p.data.wrongCount === 1 && p.data.seenCount === 1);
}

console.log('首页 · 数学二 / 数学三');
{
  reset();
  const p2 = open(P(2, 'home'), {});
  ok('数二统计 892 题 / 11 章 / 47 考点',
    p2.data.paperName === '数学二' && p2.data.stats.questions === 892 && p2.data.stats.chapters === 11 && p2.data.stats.kps === 47,
    JSON.stringify(p2.data.stats));
  redirects.length = 0;
  p2.switchVol({ currentTarget: { dataset: { k: '3' } } });
  ok('数二切数三跳分包', redirects[0] === '/packageBank3/pages/home/home', redirects[0]);

  const p3 = open(P(3, 'home'), {});
  ok('数三统计 996 题 / 20 章 / 63 考点',
    p3.data.paperName === '数学三' && p3.data.stats.questions === 996 && p3.data.stats.chapters === 20 && p3.data.stats.kps === 63,
    JSON.stringify(p3.data.stats));
  redirects.length = 0;
  p3.switchVol({ currentTarget: { dataset: { k: '1' } } });
  ok('数三切数一跳分包', redirects[0] === '/packageBank1/pages/home/home', redirects[0]);
}

console.log('章节浏览');
{
  reset();
  const p = open(P(1, 'browse'), {});
  ok('展示 22 章 73 考点 939 题', p.data.chapters.length === 22 && p.data.kpCount === 73 && p.data.totalQ === 939);
  ok('默认全部折叠', p.data.chapters.every((ch) => ch.open === false));
  p.toggleChap({ currentTarget: { dataset: { id: p.data.chapters[0].chapterId } } });
  ok('展开第一章', p.data.chapters[0].open === true && p.data.openId === p.data.chapters[0].chapterId);
  ok('第一章有考点', p.data.chapters[0].kps.length > 0 && p.data.chapters[0].kps[0].questionCount > 0);
  p.toggleChap({ currentTarget: { dataset: { id: p.data.chapters[1].chapterId } } });
  ok('展开另一章时前一章收起', p.data.chapters[0].open === false && p.data.chapters[1].open === true);
  p.toggleChap({ currentTarget: { dataset: { id: p.data.chapters[1].chapterId } } });
  ok('再点同一章收起', p.data.openId === '' && p.data.chapters.every((ch) => ch.open === false));

  navs.length = 0;
  p.goKp({ currentTarget: { dataset: { chap: ch0.chapterId, kp: kp0.kpId } } });
  ok('点考点进考点题列表',
    navs[0] === '/packageBank1/pages/list/list?mode=kp&chap=' + ch0.chapterId + '&kp=' + kp0.kpId, navs[0]);
  p.goKp({ currentTarget: { dataset: { chap: '', kp: '' } } });
  ok('空考点不跳转', navs.length === 1);
}

console.log('题目列表 · 年份整卷');
{
  reset();
  const p = open(P(1, 'list'), { mode: 'year', year: '2024' });
  ok('标题写明年份', p.data.title === '2024 年真题' && p.data.kicker === '数学一 · 整卷');
  ok('行数与 2024 年题量一致', p.data.rows.length === y24.length && p.data.total === y24.length && p.data.more === false);
  ok('行按题号升序且带摘要', p.data.rows[0].no <= p.data.rows[1].no && p.data.rows.every((r) => r.snippet && r.id));
  ok('年份列表不显示学习时间', p.data.rows.every((r) => r.time === ''));
  navs.length = 0;
  p.goQuestion({ currentTarget: { dataset: { id: y24[0].id } } });
  ok('点行进题目页并带列表上下文',
    navs[0] === '/packageBank1/pages/question/question?id=' + y24[0].id + '&mode=year&year=2024', navs[0]);

  const empty = open(P(1, 'list'), { mode: 'year', year: '1900' });
  ok('没题的年份给空态', empty.data.rows.length === 0 && empty.data.emptyText.length > 0);
  const fallback = open(P(1, 'list'), { mode: 'zzz', year: '2024' });
  ok('未知列表模式回退年份整卷', fallback.data.title === '2024 年真题' && fallback.data.rows.length === y24.length);
}

console.log('题目列表 · 按考点');
{
  reset();
  const p = open(P(1, 'list'), { mode: 'kp', chap: ch0.chapterId, kp: kp0.kpId });
  const kpList = qb.byKp(bank1, ch0.chapterId, kp0.kpId);
  ok('标题为考点名', p.data.title === kp0.kp, p.data.title);
  ok('副标题带章节名', p.data.sub.indexOf(ch0.chapter) === 0);
  ok('行数一致', p.data.rows.length === kpList.length && p.data.total === kpList.length);
  navs.length = 0;
  p.goQuestion({ currentTarget: { dataset: { id: kpList[0].id } } });
  ok('带考点上下文进题目页',
    navs[0].indexOf('?id=' + kpList[0].id + '&mode=kp&chap=') !== -1 &&
    navs[0].indexOf('&kp=' + encodeURIComponent(kp0.kpId)) !== -1, navs[0]);

  const bad = open(P(1, 'list'), { mode: 'kp', chap: 'X', kp: 'Y' });
  ok('不存在的考点给空态', bad.data.title === '未找到考点' && bad.data.rows.length === 0 && bad.data.emptyText.length > 0);
}

console.log('题目列表 · 收藏 / 错题本 / 学习记录');
{
  reset();
  const favEmpty = open(P(1, 'list'), { mode: 'fav' });
  ok('收藏为空时有引导文案', favEmpty.data.title === '我的收藏' && favEmpty.data.rows.length === 0 && favEmpty.data.emptyText.indexOf('收藏') !== -1);

  qb.toggleFav(global.wx, '1', y24[0].id);
  favEmpty.onShow();
  ok('返回列表刷新收藏', favEmpty.data.rows.length === 1 && favEmpty.data.rows[0].id === y24[0].id);
  qb.toggleFav(global.wx, '1', y24[2].id);
  const fav2 = open(P(1, 'list'), { mode: 'fav' });
  ok('收藏最近在前', fav2.data.rows.map((r) => r.id).join() === [y24[2].id, y24[0].id].join());

  qb.toggleWrong(global.wx, '1', y24[1].id);
  const wrong = open(P(1, 'list'), { mode: 'wrong' });
  ok('错题本按本机记录展示', wrong.data.title === '错题本' && wrong.data.rows.length === 1 && wrong.data.rows[0].id === y24[1].id);

  const seenEmpty = open(P(1, 'list'), { mode: 'seen' });
  ok('学习记录为空时有引导文案', seenEmpty.data.rows.length === 0 && seenEmpty.data.emptyText.indexOf('学习记录') !== -1);
  const ts = new Date(2026, 11, 17, 9, 5).getTime();
  qb.recordSeen(global.wx, '1', y24[0].id, ts);
  const seen = open(P(1, 'list'), { mode: 'seen' });
  ok('学习记录显示时间', seen.data.rows.length === 1 && seen.data.rows[0].time === '12月17日 09:05', seen.data.rows[0] && seen.data.rows[0].time);

  reset();
  for (const q of qb.flatten(bank1).slice(0, 205)) qb.toggleFav(global.wx, '1', q.id);
  const many = open(P(1, 'list'), { mode: 'fav' });
  ok('长列表最多渲染 200 行并提示', many.data.rows.length === 200 && many.data.total === 205 && many.data.more === true && many.data.shown === 200);
}

console.log('题目详情');
{
  reset();
  const q = y24[1];
  const p = open(P(1, 'question'), { id: String(q.id), mode: 'year', year: '2024' });
  ok('加载到题目', p.data.missing === false && p.data.q.id === q.id && p.data.q.stem === q.stem);
  ok('详情页打开即记学习记录', qb.seenOf(global.wx, '1')[0].id === q.id);
  ok('默认收起答案与解析', p.data.showAns === false && p.data.showSol === false);
  ok('年份整卷中间题可上一题/下一题', p.data.hasPrev === true && p.data.hasNext === true);

  p.toggleAns();
  p.toggleSol();
  ok('展开答案与解析', p.data.showAns === true && p.data.showSol === true);
  p.toggleAns();
  ok('可收起答案', p.data.showAns === false);

  p.toggleFav();
  ok('收藏写盘并回显', p.data.fav === true && qb.isFav(global.wx, '1', q.id) === true && toasts[toasts.length - 1] === '已收藏');
  p.toggleFav();
  ok('取消收藏', p.data.fav === false && qb.isFav(global.wx, '1', q.id) === false && toasts[toasts.length - 1] === '已取消收藏');
  p.toggleWrong();
  ok('记入错题本', p.data.wrong === true && qb.isWrong(global.wx, '1', q.id) === true);
  p.toggleWrong();
  ok('移出错题本', p.data.wrong === false && qb.isWrong(global.wx, '1', q.id) === false);

  redirects.length = 0;
  p.goPrev();
  ok('上一题保持年份上下文', redirects[0] === '/packageBank1/pages/question/question?id=' + y24[0].id + '&mode=year&year=2024', redirects[0]);
  p.goNext();
  ok('下一题保持年份上下文', redirects[1] === '/packageBank1/pages/question/question?id=' + y24[2].id + '&mode=year&year=2024', redirects[1]);

  // onShow 重新同步收藏/错题状态
  qb.toggleFav(global.wx, '1', q.id);
  p.onShow();
  ok('onShow 同步外部收藏状态', p.data.fav === true);

  // 选择题：选项与答案高亮
  reset();
  const c = qb.byYear(bank1, 2024).find((x) => x.type === '选择题');
  const pc = open(P(1, 'question'), { id: String(c.id) });
  ok('选择题渲染 4 个选项', pc.data.options.length === 4 && pc.data.options.map((o) => o.k).join('') === 'ABCD');
  const key = qb.answerKeys(c)[0];
  ok('只高亮正确选项', pc.data.options.filter((o) => o.on).length === 1 && pc.data.options.find((o) => o.on).k === key, key);
  ok('选择题无大纲原子考点字段时为空数组', Array.isArray(pc.data.atoms));

  // 1987–2008 题目带 syllabusAtoms
  const oldQ = qb.flatten(bank1).find((x) => x.syllabusAtoms && x.syllabusAtoms.length);
  ok('题库中存在带大纲原子考点的旧题', !!oldQ);
  if (oldQ) {
    const po = open(P(1, 'question'), { id: String(oldQ.id) });
    ok('详情展示大纲原子考点', po.data.atoms.length === oldQ.syllabusAtoms.length && !!po.data.atoms[0].text);
  }

  // 按考点上下文：只在本考点内翻题
  reset();
  const kpList = qb.byKp(bank1, ch0.chapterId, kp0.kpId);
  const kq = kpList[Math.min(1, kpList.length - 1)];
  const pk = open(P(1, 'question'), { id: String(kq.id), mode: 'kp', chap: ch0.chapterId, kp: kp0.kpId });
  ok('考点上下文加载', pk.data.q.id === kq.id);
  const kidx = kpList.findIndex((x) => x.id === kq.id);
  ok('考点内上下题标记', pk.data.hasPrev === (kidx > 0) && pk.data.hasNext === (kidx < kpList.length - 1));
  redirects.length = 0;
  if (pk.data.hasNext) {
    pk.goNext();
    ok('考点内下一题带上下文',
      redirects[0].indexOf('id=' + kpList[kidx + 1].id + '&mode=kp&chap=' + ch0.chapterId) !== -1 &&
      redirects[0].indexOf('&kp=' + encodeURIComponent(kp0.kpId)) !== -1, redirects[0]);
  }

  // 收藏/错题上下文同样可取
  reset();
  qb.toggleFav(global.wx, '1', y24[0].id);
  qb.toggleFav(global.wx, '1', y24[1].id);
  const pf = open(P(1, 'question'), { id: String(y24[1].id), mode: 'fav' });
  ok('收藏上下文可上下题（最近收藏在前）', pf.data.hasPrev === false && pf.data.hasNext === true);
  redirects.length = 0;
  pf.goNext();
  ok('收藏内下一题保持 fav 上下文', redirects[0] === '/packageBank1/pages/question/question?id=' + y24[0].id + '&mode=fav', redirects[0]);

  // 随机模式
  reset();
  const pr = open(P(1, 'question'), { random: '1' });
  ok('随机抽一题', pr.data.missing === false && pr.data.q.id > 0 && pr.data.randomMode === true);
  ok('随机模式不显示上下题', pr.data.hasPrev === false && pr.data.hasNext === false);
  ok('随机题也进学习记录', qb.seenOf(global.wx, '1').length === 1);
  redirects.length = 0;
  pr.goPrev();
  pr.goNext();
  ok('随机模式上下题无效', redirects.length === 0);
  pr.goRandom();
  ok('换一题重新随机', redirects[0] === '/packageBank1/pages/question/question?random=1', redirects[0]);

  // 不存在的题
  const pm = open(P(1, 'question'), { id: '99999999' });
  ok('未知题号给缺失态', pm.data.missing === true);
  pm.toggleFav();
  pm.goNext();
  ok('缺失态操作不崩溃不写盘', qb.idsOf(global.wx, qb.FAV_KEY, '1').length === 0);
}

console.log('题目详情 · 数学二独立数据与存储隔离');
{
  reset();
  const q2 = qb.byYear(bank2, 2024)[0];
  const p2 = open(P(2, 'question'), { id: String(q2.id), mode: 'year', year: '2024' });
  ok('数二详情取数二题库', p2.data.q.stem === q2.stem && p2.data.q.year === 2024);
  p2.toggleFav();
  ok('数二收藏记在卷 2 下', qb.isFav(global.wx, '2', q2.id) === true && qb.isFav(global.wx, '1', q2.id) === false);
  qb.recordSeen(global.wx, '2', q2.id, 1000);
  ok('数二学习记录不串数一', qb.seenOf(global.wx, '2').length === 1 && qb.seenOf(global.wx, '1').length === 0);
}

console.log('搜题');
{
  reset();
  const p = open(P(1, 'search'), {});
  ok('初始化题型筛选', p.data.types[0] === '全部' && p.data.types.indexOf('选择题') !== -1 && p.data.type === '全部');
  ok('初始未搜索', p.data.searched === false && p.data.rows.length === 0);

  p.onKw({ detail: { value: '极限' } });
  const expect = qb.search(bank1, { kw: '极限' });
  ok('输入关键词自动搜索', p.data.searched === true && p.data.total === expect.length && p.data.total > 0);
  ok('结果行带摘要与考点', p.data.rows.length > 0 && p.data.rows.every((r) => r.snippet && r.type));
  ok('超过 100 条只渲染前 100 条', p.data.total <= 100 || (p.data.rows.length === 100 && p.data.more === true));

  p.pickType({ currentTarget: { dataset: { t: '选择题' } } });
  ok('按题型过滤', p.data.type === '选择题' && p.data.rows.length > 0 && p.data.rows.every((r) => r.type === '选择题') &&
    p.data.total === qb.search(bank1, { kw: '极限', type: '选择题' }).length);

  p.clear();
  ok('清空关键词保留题型筛选并重搜', p.data.kw === '' && p.data.searched === true && p.data.rows.every((r) => r.type === '选择题'));
  ok('空关键词 + 题型筛选结果超限提示', p.data.total > 100 && p.data.rows.length === 100 && p.data.more === true, String(p.data.total));
  p.pickType({ currentTarget: { dataset: { t: '全部' } } });
  ok('关键词和题型都为空时回到引导态', p.data.searched === false && p.data.rows.length === 0);

  p.onKw({ detail: { value: 'zzz不存在zzz' } });
  ok('无命中给空态', p.data.searched === true && p.data.total === 0 && p.data.rows.length === 0);

  p.onKw({ detail: { value: '极限' } });
  navs.length = 0;
  p.goQuestion({ currentTarget: { dataset: { id: p.data.rows[0].id } } });
  ok('点搜索结果进题目页', navs[0] === '/packageBank1/pages/question/question?id=' + p.data.rows[0].id, navs[0]);
  p.goQuestion({ currentTarget: { dataset: { id: 0 } } });
  ok('非法 id 不跳转', navs.length === 1);
}

console.log('主包入口与分包一致性');
{
  reset();
  storage[qb.VOL_KEY] = '1';
  const mapCfg = loadPage('pages/map/map.js');
  mapCfg.goBank.call({ data: { vol: '2' } });
  ok('考点页入口跳当前卷题库', navs[0] === '/packageBank2/pages/home/home' && storage[qb.VOL_KEY] === '2', navs[0]);
  navs.length = 0;
  const intakeCfg = loadPage('pages/intake/intake.js');
  intakeCfg.goBank.call({ data: { vol: '3' } });
  ok('首页入口跳当前卷题库', navs[0] === '/packageBank3/pages/home/home' && storage[qb.VOL_KEY] === '3', navs[0]);

  const pages = ['home', 'browse', 'list', 'question', 'search'];
  let same = true;
  for (const pg of pages) {
    for (const ext of ['.js', '.wxml', '.json']) {
      const a = fs.readFileSync(path.join(ROOT, 'packageBank1/pages', pg, pg + ext), 'utf8');
      for (const v of ['2', '3']) {
        const b = fs.readFileSync(path.join(ROOT, 'packageBank' + v + '/pages', pg, pg + ext), 'utf8');
        if (a !== b) same = false;
      }
    }
  }
  ok('三卷分包页面代码完全一致（由同一模板生成）', same);
  ok('各卷 vol.js 与数据归属一致',
    require(path.join(ROOT, 'packageBank1/vol.js')) === '1' &&
    require(path.join(ROOT, 'packageBank2/vol.js')) === '2' &&
    require(path.join(ROOT, 'packageBank3/vol.js')) === '3');
  ok('三卷数据 paper 字段正确', bank1.paper === '数学一' && bank2.paper === '数学二' && bank3.paper === '数学三');

  function dirSize(dir) {
    let sum = 0;
    for (const name of fs.readdirSync(dir)) {
      const p = path.join(dir, name);
      const st = fs.statSync(p);
      sum += st.isDirectory() ? dirSize(p) : st.size;
    }
    return sum;
  }
  for (const v of ['1', '2', '3']) {
    const size = dirSize(path.join(ROOT, 'packageBank' + v));
    ok('packageBank' + v + ' 小于微信分包 2MB 上限', size < 2 * 1024 * 1024, Math.round(size / 1024) + 'KB');
  }
  ok('packageExam 已移除旧版 2.8MB 题库副本', !fs.existsSync(path.join(ROOT, 'packageExam/data/qbank-by-chapter')));
}

console.log('2027 扫描版（pending）');
{
  reset();
  const q = qb.byYear(bank1, 2027)[0];
  const p = open(P(1, 'question'), { id: String(q.id), mode: 'year', year: '2027' });
  ok('2027 题目可打开且标记 pending', p.data.missing === false && p.data.q.pending === true && p.data.q.year === 2027);
  ok('2027 答案/解析给占位文案', p.data.q.answer.indexOf('暂无答案') !== -1 && p.data.q.solution.indexOf('暂无解析') !== -1);
  const c = qb.byYear(bank1, 2027).find((x) => x.type === '选择题');
  const pc = open(P(1, 'question'), { id: String(c.id) });
  ok('2027 选择题 4 选项但不高亮答案', pc.data.options.length === 4 && pc.data.options.every((o) => !o.on));
}

console.log('首页加载触发旧题号迁移');
{
  reset();
  delete storage[qb.MIGRATED_KEY];
  const wq = qb.flatten(bank1).find((q) => q.legacyId);
  storage[qb.FAV_KEY] = { '1': [wq.legacyId], '2': [], '3': [] };
  const p = open(P(1, 'home'), {});
  p.onShow();
  ok('打开首页把旧收藏迁成新 id', qb.idsOf(global.wx, qb.FAV_KEY, '1').join() === String(wq.id) && p.data.favCount === 1);
  ok('迁移标记已写', !!storage[qb.MIGRATED_KEY] && storage[qb.MIGRATED_KEY]['1'] === true);
}

console.log('\n' + (fail ? '失败 ' + fail + ' 项，通过 ' + pass + ' 项' : '全部通过（' + pass + ' 项）'));
process.exit(fail ? 1 : 0);

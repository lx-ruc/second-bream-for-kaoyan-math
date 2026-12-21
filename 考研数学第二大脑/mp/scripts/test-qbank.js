/**
 * 题库共享逻辑冒烟。跑法：node scripts/test-qbank.js
 * 直接读三卷分包里真实生成的数据，验证统计、检索、学习记录和存储边界。
 */
const path = require('path');

let pass = 0;
let fail = 0;
const ok = (name, cond, extra) => {
  if (cond) { pass += 1; console.log('  ✓ ' + name); }
  else { fail += 1; console.log('  ✗ ' + name + (extra ? '  [' + extra + ']' : '')); }
};

const ROOT = path.resolve(__dirname, '..');
const qb = require(path.join(ROOT, 'utils/qbank.js'));
const banks = {
  '1': require(path.join(ROOT, 'packageBank1/data/qbank.js')),
  '2': require(path.join(ROOT, 'packageBank2/data/qbank.js')),
  '3': require(path.join(ROOT, 'packageBank3/data/qbank.js')),
};

function mockStorage() {
  const map = {};
  return {
    map,
    getStorageSync: (k) => (k in map ? map[k] : ''),
    setStorageSync: (k, v) => { map[k] = v; },
  };
}

console.log('卷别与路径');
{
  ok('三卷配置完整', qb.PAPERS.length === 3 && qb.PAPERS.map((p) => p.n).join('/') === '数学一/数学二/数学三');
  ok('数一卷首页路径', qb.homeOf('1') === '/packageBank1/pages/home/home');
  ok('数二级路径', qb.pageOf('2', 'search') === '/packageBank2/pages/search/search');
  ok('paperOf 未知卷回退数一', qb.paperOf('9').k === '1');
  const st = mockStorage();
  ok('未记录时 readVol 用默认', qb.readVol(st, '2') === '2');
  ok('writeVol 校验非法卷', qb.writeVol(st, '9') === '' && st.map[qb.VOL_KEY] === undefined);
  ok('writeVol 写合法卷', qb.writeVol(st, '3') === '3' && qb.readVol(st, '1') === '3');
  ok('readVol 忽略脏数据', (st.map[qb.VOL_KEY] = 'x', qb.readVol(st, '2') === '2'));
}

console.log('统计与结构');
{
  const expect = { '1': { q: 939, ch: 22, kp: 73 }, '2': { q: 892, ch: 11, kp: 47 }, '3': { q: 996, ch: 20, kp: 63 } };
  let grand = 0;
  for (const k of Object.keys(banks)) {
    const b = banks[k];
    const st = qb.stats(b);
    grand += st.questions;
    ok('数' + k + ' 年份跨度 1987–2027', st.from === 1987 && st.to === 2027 && st.span === 41, st.from + '-' + st.to);
    ok('数' + k + ' 年份数 41 且倒序', st.years.length === 41 && st.years[0].y === 2027 && st.years[40].y === 1987);
    ok('数' + k + ' 题量/章节/考点', st.questions === expect[k].q && st.chapters === expect[k].ch && st.kps === expect[k].kp,
      [st.questions, st.chapters, st.kps].join('/'));
    const sumYears = st.years.reduce((n, y) => n + y.n, 0);
    ok('数' + k + ' 各年题量合计 = 总题量', sumYears === st.questions, String(sumYears));
    ok('数' + k + ' 每年都有题且书籍色调在 0–5', st.years.every((y) => y.n > 0 && y.tone >= 0 && y.tone < qb.BOOK_TONES));
    ok('数' + k + ' 题型汇总合计 = 总题量', st.types.reduce((n, t) => n + st.byType[t], 0) === st.questions);

    const flat = qb.flatten(b);
    ok('数' + k + ' flatten 同对象缓存', flat === qb.flatten(b) && flat.length === st.questions);
    ok('数' + k + ' flatten 字段完整', flat.every((q) => q.id && q.year && q.no && q.type && q.stem && q.answer && q.solution && q.chapter && q.kp));
    const choices = flat.filter((q) => q.type === '选择题');
    ok('数' + k + ' 选择题均有 4 选项', choices.length > 0 && choices.every((q) => q.options && Object.keys(q.options).length === 4));
    ok('数' + k + ' 非选择题 options 归一为 null', flat.filter((q) => q.type !== '选择题').every((q) => q.options === null));
    ok('数' + k + ' 选择题答案可高亮（2027 待答案除外）', choices.filter((q) => !q.pending).every((q) => qb.answerKeys(q).length === 1) &&
      choices.filter((q) => q.pending).length > 0 && choices.filter((q) => q.pending).every((q) => qb.answerKeys(q).length === 0));
    ok('数' + k + ' 非选择题无选项字母', flat.filter((q) => q.type !== '选择题').every((q) => qb.optionsOf(q).length === 0 && qb.answerKeys(q).length === 0));

    const chs = qb.chapters(b);
    ok('数' + k + ' 章节目录与统计一致', chs.length === st.chapters && chs.reduce((n, ch) => n + ch.kps.length, 0) === st.kps);
    ok('数' + k + ' 章节题量合计 = 总题量', chs.reduce((n, ch) => n + ch.questionCount, 0) === st.questions);
  }
  ok('三卷合计 2827 题次', grand === 939 + 892 + 996, String(grand));
  const allFlat = Object.keys(banks).reduce((a, k) => a.concat(qb.flatten(banks[k])), []);
  ok('2027 共 66 题次且全部 pending', allFlat.filter((q) => q.year === 2027).length === 66 && allFlat.filter((q) => q.year === 2027).every((q) => q.pending));
  ok('全部题目带 legacyId 或属于 2027 / 新增历史卷', allFlat.filter((q) => !q.legacyId && !q.pending).every((q) => q.year <= 1996));
}

console.log('按年 / 按考点 / 按 id');
{
  const b = banks['1'];
  const y24 = qb.byYear(b, 2024);
  ok('数一 2024 年题量与统计一致', y24.length === qb.stats(b).byYear[2024] && y24.length > 0);
  ok('数一 2024 年按题号升序', y24.every((q, i) => i === 0 || y24[i - 1].no <= q.no));
  ok('数一 考生年份过滤正确', y24.every((q) => q.year === 2024));
  ok('未知年份返回空', qb.byYear(b, 1900).length === 0);

  const ch = b.chapters[0];
  const kp = ch.kps[0];
  const list = qb.byKp(b, ch.chapterId, kp.kpId);
  ok('数一 首考点有题且考点匹配', list.length > 0 && list.every((q) => q.chapterId === ch.chapterId && q.kpId === kp.kpId));
  ok('按考点倒序（年份降序）', list.every((q, i) => i === 0 || list[i - 1].year >= q.year));
  ok('未知考点返回空', qb.byKp(b, 'nope', 'nope').length === 0);

  const one = y24[0];
  ok('findById 命中', qb.findById(b, one.id).stem === one.stem);
  ok('findById 未知返回 null', qb.findById(b, 99999999) === null);
  ok('optionsOf 生成 A/B/C/D 数组', (() => {
    const c = qb.flatten(b).find((q) => q.type === '选择题');
    const os = qb.optionsOf(c);
    return os.length === 4 && os.map((o) => o.k).join('') === 'ABCD' && os.every((o) => typeof o.v === 'string' && o.v.length > 0);
  })());
}

console.log('搜索');
{
  const b = banks['2'];
  const all = qb.search(b, {});
  ok('空条件返回全卷', all.length === qb.stats(b).questions);
  ok('搜索结果默认年份降序', all.every((q, i) => i === 0 || all[i - 1].year >= q.year));

  const hit = qb.search(b, { kw: '极限' });
  ok('关键词「极限」有命中', hit.length > 0);
  ok('命中都可以在题干/选项/考点/章节里找到关键词', hit.every((q) => {
    const os = q.options ? Object.values(q.options).join(' ') : '';
    return [q.stem, os, q.kp, q.chapter, q.type, q.year, q.no].join(' ').toLowerCase().indexOf('极限') !== -1;
  }));

  const multi = qb.search(b, { kw: '极限 连续' });
  ok('多关键词要求同时命中', multi.length > 0 && multi.length <= hit.length);
  ok('搜索年份 2024', qb.search(b, { kw: '2024' }).every((q) => q.year === 2024));
  ok('按题型筛选', qb.search(b, { type: '填空题' }).every((q) => q.type === '填空题'));
  const combo = qb.search(b, { kw: '极限', type: '选择题' });
  ok('关键词 + 题型组合', combo.length > 0 && combo.every((q) => q.type === '选择题'));
  ok('无命中返回空数组', qb.search(b, { kw: '这个词一定不存在zzz' }).length === 0);
}

console.log('随机与摘要');
{
  const b = banks['3'];
  const q = qb.randomQuestion(b);
  ok('随机抽题返回本卷题目', q && q.id && q.stem);
  const q2 = qb.randomQuestion(b, q.id);
  ok('可排除当前题', q2 && q2.id !== q.id);
  ok('snippet 超长截断加省略号', qb.snippet('一二三四五六七八九十', 5) === '一二三四五…');
  ok('snippet 空白归一', qb.snippet('  极限\n  连续 ', 20) === '极限 连续');
  const row = qb.toRow(q, 30);
  ok('toRow 带 id/年份/题号/题型/摘要', row.id === q.id && row.year === q.year && row.no === q.no && row.type === q.type && typeof row.snippet === 'string');
}

console.log('本机记录（收藏 / 错题 / 学习记录）');
{
  const s = mockStorage();
  ok('初始收藏为空', qb.idsOf(s, qb.FAV_KEY, '1').length === 0 && qb.isFav(s, '1', 1) === false);
  const r1 = qb.toggleFav(s, '1', 49);
  ok('收藏打开', r1.on === true && r1.ids.join() === '49' && qb.isFav(s, '1', 49) === true);
  ok('收藏按卷隔离', qb.isFav(s, '2', 49) === false);
  qb.toggleFav(s, '1', 50);
  ok('新收藏排最前', qb.idsOf(s, qb.FAV_KEY, '1').join() === '50,49');
  const r2 = qb.toggleFav(s, '1', 50);
  ok('再点取消收藏', r2.on === false && r2.ids.join() === '49');
  qb.toggleFav(s, '1', 49);
  ok('全部取消后为空', qb.idsOf(s, qb.FAV_KEY, '1').length === 0);

  const w1 = qb.toggleWrong(s, '3', 77);
  ok('错题本打开', w1.on === true && qb.isWrong(s, '3', 77) === true && qb.isFav(s, '3', 77) === false);
  qb.toggleWrong(s, '3', 77);
  ok('错题本取消', qb.idsOf(s, qb.WRONG_KEY, '3').length === 0);

  ok('记录非法 id 不写盘', qb.toggleFav(s, '1', 'abc').on === false && qb.idsOf(s, qb.FAV_KEY, '1').length === 0);
  ok('非法卷别不写盘', qb.toggleFav(s, '9', 1).ids.length === 0);

  qb.recordSeen(s, '1', 11, 1000);
  qb.recordSeen(s, '1', 12, 2000);
  const st = qb.recordSeen(s, '1', 11, 3000);
  ok('学习记录最近在前且去重', st.length === 2 && st[0].id === 11 && st[0].ts === 3000 && st[1].id === 12);
  ok('学习记录按卷隔离', qb.seenOf(s, '2').length === 0);
  for (let i = 0; i < qb.SEEN_MAX + 15; i++) qb.recordSeen(s, '2', 1000 + i, 5000 + i);
  ok('学习记录有上限', qb.seenOf(s, '2').length === qb.SEEN_MAX, String(qb.seenOf(s, '2').length));
  ok('学习记录最新一条在最前', qb.seenOf(s, '2')[0].id === 1000 + qb.SEEN_MAX + 14);

  // 脏存储：数组里混入非数字 / 重复 / 非对象
  s.setStorageSync(qb.FAV_KEY, { '1': ['49', 49, 'x', null, 50], '2': 'bad' });
  ok('脏收藏数据清洗', qb.idsOf(s, qb.FAV_KEY, '1').join() === '49,50' && qb.idsOf(s, qb.FAV_KEY, '2').length === 0);
  s.setStorageSync(qb.SEEN_KEY, { '1': [{ id: '11', ts: '5' }, { id: 11, ts: 9 }, null] });
  ok('脏学习记录清洗', qb.seenOf(s, '1').length === 1 && qb.seenOf(s, '1')[0].ts === 5);
}

console.log('列表来源 listFor');
{
  const b = banks['1'];
  const s = mockStorage();
  const y24 = qb.listFor(b, s, '1', { mode: 'year', year: 2024 });
  ok('year 模式 = byYear', y24.length === qb.byYear(b, 2024).length);
  const ch = b.chapters[0];
  const kp = ch.kps[0];
  ok('kp 模式 = byKp', qb.listFor(b, s, '1', { mode: 'kp', chap: ch.chapterId, kp: kp.kpId }).length === qb.byKp(b, ch.chapterId, kp.kpId).length);

  qb.toggleFav(s, '1', y24[0].id);
  qb.toggleFav(s, '1', 99999999);
  const favs = qb.listFor(b, s, '1', { mode: 'fav' });
  ok('fav 模式按收藏顺序且跳过已不存在的题', favs.length === 1 && favs[0].id === y24[0].id);

  qb.toggleWrong(s, '1', y24[1].id);
  const wrongs = qb.listFor(b, s, '1', { mode: 'wrong' });
  ok('wrong 模式返回错题', wrongs.length === 1 && wrongs[0].id === y24[1].id);

  const seenQ = qb.byYear(b, 2024)[0];
  qb.recordSeen(s, '1', seenQ.id, 1000);
  const seen = qb.listFor(b, s, '1', { mode: 'seen' });
  ok('seen 模式带 seenAt', seen.length === 1 && seen[0].id === seenQ.id && seen[0].seenAt === 1000);
  ok('未知模式返回空', qb.listFor(b, s, '1', { mode: 'zzz' }).length === 0);
}

console.log('旧题号迁移（legacyId → 新 id）');
{
  const b = banks['1'];
  const withLegacy = qb.flatten(b).filter((q) => q.legacyId);
  ok('新题库带 legacyId 映射', withLegacy.length > 0 && withLegacy.every((q) => q.legacyId > 0 && q.legacyId !== q.id || q.legacyId === q.id));
  const q1 = withLegacy[0];
  const q2 = withLegacy[1];
  const s = mockStorage();
  s.setStorageSync(qb.FAV_KEY, { '1': [q1.legacyId, 99999999], '2': [q1.legacyId], '3': [] });
  s.setStorageSync(qb.WRONG_KEY, { '1': [q2.legacyId], '2': [], '3': [] });
  s.setStorageSync(qb.SEEN_KEY, { '1': [{ id: q1.legacyId, ts: 1000 }, { id: q1.legacyId, ts: 900 }], '2': [], '3': [] });
  const r = qb.migrateLegacy(s, b, '1');
  ok('首次迁移执行并改写三处记录', r.migrated === true && r.changed >= 2);
  ok('收藏旧 id 换成新 id、无效 id 丢弃', qb.idsOf(s, qb.FAV_KEY, '1').join() === String(q1.id));
  ok('错题旧 id 换成新 id', qb.idsOf(s, qb.WRONG_KEY, '1').join() === String(q2.id));
  ok('学习记录旧 id 换成新 id 并去重', qb.seenOf(s, '1').length === 1 && qb.seenOf(s, '1')[0].id === q1.id && qb.seenOf(s, '1')[0].ts === 1000);
  ok('其它卷不被误改', qb.idsOf(s, qb.FAV_KEY, '2').join() === String(q1.legacyId));
  ok('迁移标记按卷写入', s.map[qb.MIGRATED_KEY] && s.map[qb.MIGRATED_KEY]['1'] === true && !s.map[qb.MIGRATED_KEY]['2']);
  qb.toggleFav(s, '1', q2.id);
  const r2 = qb.migrateLegacy(s, b, '1');
  ok('再次调用幂等，不重复换算', r2.migrated === false && qb.idsOf(s, qb.FAV_KEY, '1').join() === [q2.id, q1.id].join());
  ok('无旧记录的卷首次迁移也会落标记', qb.migrateLegacy(s, b, '2').migrated === true && s.map[qb.MIGRATED_KEY]['2'] === true);
  ok('非法卷别不迁移', qb.migrateLegacy(s, b, '9').migrated === false);
}

console.log('时间格式化');
{
  const ts = new Date(2026, 11, 17, 9, 5).getTime();
  ok('合法时间戳格式化', qb.formatTime(ts) === '12月17日 09:05', qb.formatTime(ts));
  ok('空/非法时间戳返回空串', qb.formatTime(0) === '' && qb.formatTime('x') === '' && qb.formatTime(NaN) === '');
}

console.log('\n' + (fail ? '失败 ' + fail + ' 项，通过 ' + pass + ' 项' : '全部通过（' + pass + ' 项）'));
process.exit(fail ? 1 : 0);

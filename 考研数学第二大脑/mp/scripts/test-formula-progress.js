/**
 * 公式背记进度回归。跑法：node scripts/test-formula-progress.js
 *
 * 覆盖 spec formula-memory：三档自评的升降级、封顶、队列顺序、空队列提示、
 * 存储损坏降级，以及 spec paper-selection：切卷不改进度、卷别键隔离。
 */
const path = require('path');
const P = require(path.resolve(__dirname, '..', 'utils', 'formulaProgress.js'));
const PAPER = require(path.resolve(__dirname, '..', 'utils', 'formulaPaper.js'));

let pass = 0;
let fail = 0;
const ok = (name, cond, extra) => {
  if (cond) { pass += 1; console.log('  ✓ ' + name); }
  else { fail += 1; console.log('  ✗ ' + name + (extra ? '  [' + extra + ']' : '')); }
};

const TODAY = '2026-12-14';

console.log('formulaProgress · 三档自评');
{
  const r2 = { level: 2, due: TODAY, last: TODAY, lastChoice: 'known' };

  const known = P.grade(r2, 'known', TODAY);
  ok('记得：2 → 3，7 天后', known.level === 3 && known.due === '2026-12-21', JSON.stringify(known));

  const vague = P.grade(r2, 'vague', TODAY);
  ok('模糊：等级不变，3 天后', vague.level === 2 && vague.due === '2026-12-17', JSON.stringify(vague));

  const forgot = P.grade({ level: 5, due: TODAY }, 'forgot', TODAY);
  ok('忘了：5 → 1，明天', forgot.level === 1 && forgot.due === '2026-12-15', JSON.stringify(forgot));

  const capped = P.grade({ level: 5, due: TODAY }, 'known', TODAY);
  ok('封顶：5 仍 5，30 天后', capped.level === 5 && capped.due === '2027-01-13', JSON.stringify(capped));

  const fresh = P.grade(undefined, 'vague', TODAY);
  ok('新卡模糊：起于 1 级', fresh.level === 1 && fresh.due === '2026-12-15', JSON.stringify(fresh));

  const freshKnown = P.grade(undefined, 'known', TODAY);
  ok('新卡记得：1 级，明天', freshKnown.level === 1 && freshKnown.due === '2026-12-15', JSON.stringify(freshKnown));

  let threw = false;
  try { P.grade(r2, 'whatever', TODAY); } catch (e) { threw = true; }
  ok('未知档位抛错', threw);
}

console.log('formulaProgress · 不可变');
{
  const records = { a: { level: 1, due: TODAY, last: TODAY, lastChoice: 'forgot' } };
  const next = P.applyGrade(records, 'a', 'known', TODAY);
  ok('原 records 未被改写', records.a.level === 1);
  ok('返回新 records 且已推进', next.a.level === 2 && next !== records);
}

console.log('formulaProgress · 队列');
{
  const entries = [{ id: 'a' }, { id: 'b' }, { id: 'c' }, { id: 'd' }];
  const records = {
    a: { level: 1, due: '2026-12-20', last: TODAY, lastChoice: 'known' },  // 未到期
    b: { level: 1, due: '2026-12-10', last: TODAY, lastChoice: 'forgot' }, // 到期更早
    c: { level: 1, due: '2026-12-14', last: TODAY, lastChoice: 'vague' },  // 今天到期
    // d 无记录 → 新卡
  };
  const q = P.buildQueue(entries, records, TODAY);
  ok('到期优先且按到期日升序', q.list.map((e) => e.id).join('') === 'bcd', q.list.map((e) => e.id).join(''));
  ok('统计到期/新卡/以后', q.dueCount === 2 && q.freshCount === 1 && q.laterCount === 1);
  ok('无到期新卡时给出下次到期日', q.nextDue === '2026-12-20', q.nextDue);

  const empty = P.buildQueue([{ id: 'a' }], records, TODAY);
  ok('全部未到期时队列为空', empty.list.length === 0 && empty.nextDue === '2026-12-20');
}

console.log('formulaProgress · 存储损坏');
{
  ok('null → 空表', Object.keys(P.sanitize(null)).length === 0);
  ok('数组 → 空表', Object.keys(P.sanitize([1, 2])).length === 0);
  ok('坏记录被丢掉', Object.keys(P.sanitize({ a: 'x', b: { level: 'q' }, c: { level: 1, due: '2026-12-15' } })).join() === 'c');
}

console.log('formulaProgress · 概览');
{
  const entries = [{ id: 'a' }, { id: 'b' }, { id: 'c' }];
  const records = {
    a: { level: 1, due: '2026-12-14', last: TODAY, lastChoice: 'vague' },
    b: { level: 3, due: '2026-12-20', last: TODAY, lastChoice: 'known' },
  };
  const s = P.summarize(entries, records, TODAY);
  ok('总数/已评/今日应背/新卡', s.total === 3 && s.graded === 2 && s.dueToday === 1 && s.fresh === 1, JSON.stringify(s));
}

console.log('formulaPaper · 卷别键');
{
  const make = (init) => {
    const store = Object.assign({}, init);
    return { store, get: (k) => (k in store ? store[k] : ''), set: (k, v) => { store[k] = v; } };
  };

  const fresh = make({});
  ok('空存储时不猜卷', PAPER.read(fresh).paper === '');

  const inherit = make({ 'ekb.vol': '2' });
  const r = PAPER.read(inherit);
  ok('首次从 ekb.vol 继承', r.paper === '2' && r.inherited === true);
  ok('继承写进 ekb.paper', inherit.store['ekb.paper'] === '2');

  const bad = make({ 'ekb.paper': 'x', 'ekb.vol': '3' });
  ok('非法值视为未选择并重新继承', PAPER.read(bad).paper === '3');

  const own = make({ 'ekb.paper': '3', 'ekb.vol': '1' });
  ok('已有 ekb.paper 时不再读 ekb.vol', PAPER.read(own).paper === '3' && !PAPER.read(own).inherited);

  const iso = make({ 'ekb.paper': '1', 'ekb.vol': '1', 'ekb.syl.vol': '1', 'ekb.syltree.vol': '3' });
  PAPER.write(iso, '2');
  ok('切公式卷不动其它三个键',
    iso.store['ekb.vol'] === '1' && iso.store['ekb.syl.vol'] === '1' && iso.store['ekb.syltree.vol'] === '3');

  let threw = false;
  try { PAPER.write(iso, '9'); } catch (e) { threw = true; }
  ok('非法卷别拒绝写入', threw);

  ok('全称转键', PAPER.keyOfPaperName('数学二') === '2' && PAPER.keyOfPaperName('数学四') === '');
}

console.log('spec 场景 · 切卷保留进度');
{
  const mk = (part) => ({ papers: [part] });
  const math1 = [{ id: 'x' }, { id: 'y' }];
  const records = P.applyGrade(P.applyGrade({}, 'x', 'known', TODAY), 'y', 'forgot', TODAY);
  const before = JSON.stringify(records);
  // 切到数三：条目换了，但 records 原样带着
  const q3 = P.buildQueue([{ id: 'z' }], records, TODAY);
  ok('切卷后条目队列只含本卷', q3.list.length === 1 && q3.list[0].id === 'z');
  ok('切回后进度完整', JSON.stringify(records) === before && records.x.level === 1);

  const back = P.buildQueue(math1, records, '2026-12-15');
  ok('切回本卷：次日两张都到期，按章节顺序重建',
    back.list.map((e) => e.id).join('') === 'xy',
    JSON.stringify(back.list.map((e) => e.id)));
  void mk;
}

console.log('');
console.log(`${pass} 通过, ${fail} 失败`);
process.exit(fail ? 1 : 0);

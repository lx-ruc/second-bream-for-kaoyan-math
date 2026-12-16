/**
 * 公式数据契约回归。跑法：node scripts/test-formula-data.js
 *
 * 对照 spec formula-deck-data：
 *   - 每条有 id，全表唯一，重复生成恒定
 *   - 条目 papers ⊆ 所在章 papers
 *   - paperChapters[卷] 与该卷实有章节集合完全相等（不多不少）
 *   - 同章内标题不重复；标题里不残留「数一/数二/数三」
 *   - 小程序数据模块的字段是数据生成脚本的产物（含 id、纯文本标题注解）
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const CANON = path.resolve(ROOT, '../../data/external/formulas.json');
const MP_DATA = path.resolve(ROOT, 'packageFormula/data/formulas.js');

let pass = 0;
let fail = 0;
const ok = (name, cond, extra) => {
  if (cond) { pass += 1; console.log('  ✓ ' + name); }
  else { fail += 1; console.log('  ✗ ' + name + (extra ? '  [' + extra + ']' : '')); }
};

if (!fs.existsSync(CANON)) {
  console.log('  ✗ 找不到正典 formulas.json：' + CANON);
  process.exit(1);
}
const data = JSON.parse(fs.readFileSync(CANON, 'utf8'));

const entries = data.chapters.flatMap((c) => c.entries.map((e) => ({ ...e, part: c.part, chapter: c.chapter, chPapers: c.papers })));
const PAPERS = ['数学一', '数学二', '数学三'];

console.log('正典数据');
ok('条目都带 id', entries.every((e) => typeof e.id === 'string' && e.id.length > 0));
{
  const ids = entries.map((e) => e.id);
  ok('id 全表唯一', new Set(ids).size === ids.length, `${ids.length - new Set(ids).size} 个重复`);
}
ok('条目 papers ⊆ 章 papers', entries.every((e) => e.papers.every((p) => e.chPapers.includes(p))));
ok('标题不残留卷别', entries.every((e) => !/数[一二三]/.test(e.title)));

{
  const dup = [];
  for (const ch of data.chapters) {
    const seen = new Set();
    for (const e of ch.entries) {
      if (seen.has(e.title)) dup.push(`${ch.chapter} / ${e.title}`);
      seen.add(e.title);
    }
  }
  ok('同章内标题不重复', dup.length === 0, dup.slice(0, 3).join('；'));
}

console.log('每卷章序');
for (const paper of PAPERS) {
  const listed = new Set((data.paperChapters[paper] || []).map((c) => `${c.part}::${c.chapter}`));
  const actual = new Set(
    data.chapters.filter((c) => c.entries.some((e) => e.papers.includes(paper))).map((c) => `${c.part}::${c.chapter}`),
  );
  const extra = [...listed].filter((k) => !actual.has(k));
  const missing = [...actual].filter((k) => !listed.has(k));
  ok(`${paper} 章序与实有章节一致`,
    extra.length === 0 && missing.length === 0,
    `多 ${extra.join(',')} 少 ${missing.join(',')}`);
}

console.log('正典文件');
ok('formulas.json 位于仓库顶层 data/external/', fs.existsSync(CANON));

console.log('小程序数据模块');
if (!fs.existsSync(MP_DATA)) {
  ok('数据模块已生成', false, '先跑 node scripts/build-mp-formulas.cjs --data');
} else {
  const mp = require(MP_DATA);
  const mpEntries = mp.chapters.flatMap((c) => c.entries);
  ok('条目数与正典一致', mpEntries.length === entries.length, `${mpEntries.length} vs ${entries.length}`);
  ok('模块内 id 与正典一一对应', new Set(mpEntries.map((e) => e.id)).size === mpEntries.length &&
    mpEntries.every((e) => entries.some((x) => x.id === e.id)));
  ok('标题/注解已转成纯文本（不含 $）',
    mpEntries.every((e) => !e.title.includes('$') && !e.note.includes('$')));
  ok('模块不含 byKp', !('byKp' in mp));
  ok('每卷章序齐备', PAPERS.every((p) => Array.isArray(mp.paperChapters[p])));
}

console.log('');
console.log(`${pass} 通过, ${fail} 失败`);
process.exit(fail ? 1 : 0);

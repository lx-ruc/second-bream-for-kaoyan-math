/**
 * 给公式条目补稳定 id（一次性，可重复执行）。
 *
 *   node scripts/add-formula-ids.cjs
 *
 * id = 'f_' + sha1(part|chapter|title) 前 10 位。
 * 不含数组下标、不含 latex：章节内条目增删不影响其它 id，改一个排版笔误也不丢进度。
 * 用 title 参与哈希，所以公式改名会得到新 id —— 本脚本会把变化的条目打印出来。
 *
 * 正典只有一份：仓库顶层 data/external/formulas.json。
 */
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const ROOT = path.resolve(__dirname, '..', '..');
const CANON = path.join(ROOT, 'data/external/formulas.json');

const ID_PREFIX = 'f_';
const ID_LEN = 10;

function stableId(part, chapter, title) {
  const h = crypto.createHash('sha1').update(`${part}|${chapter}|${title}`, 'utf8').digest('hex');
  return ID_PREFIX + h.slice(0, ID_LEN);
}

function readJson(file) {
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

function ensureIds(data) {
  const seen = new Map();
  const added = [];
  const renamed = [];
  const collisions = [];

  for (const ch of data.chapters) {
    for (const e of ch.entries) {
      const next = stableId(ch.part, ch.chapter, e.title);
      if (e.id && e.id !== next) renamed.push({ from: e.id, to: next, title: e.title });
      if (seen.has(next)) collisions.push({ id: next, a: seen.get(next), b: e.title });
      else seen.set(next, e.title);
      if (!e.id) added.push({ id: next, title: e.title });
      e.id = next;
    }
  }

  if (collisions.length) {
    const detail = collisions.map((c) => `  ${c.id}: ${c.a} / ${c.b}`).join('\n');
    throw new Error(`id 冲突 ${collisions.length} 条，需要加长摘要：\n${detail}`);
  }
  return { added, renamed, total: seen.size };
}

function main() {
  const data = readJson(CANON);
  const { added, renamed, total } = ensureIds(data);

  fs.writeFileSync(CANON, JSON.stringify(data, null, 2) + '\n', 'utf8');

  console.log(`条目 ${total} 条，新增 id ${added.length} 条，改名 ${renamed.length} 条。`);
  if (added.length) {
    for (const a of added.slice(0, 5)) console.log(`  + ${a.id}  ${a.title}`);
    if (added.length > 5) console.log(`  …另有 ${added.length - 5} 条`);
  }
  for (const r of renamed) console.log(`  ~ ${r.from} → ${r.to}  ${r.title}`);
  console.log(`已写入 ${path.relative(ROOT, CANON)}`);
}

if (require.main === module) main();
module.exports = { stableId, ensureIds };

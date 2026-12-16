#!/usr/bin/env node
/**
 * 把 data/classify/out-NN.txt 汇总成 anno-1987-labels.json。
 *
 * 判题结果是可以错的，所以这里把校验放在最前面：id 必须存在、卷别必须覆盖、
 * 每题必须且只能出现一次、置信度必须是 h/m/l。任何一条不过就直接失败，
 * 不做「猜着修」——错一个 id，1987-2026 的考点统计就整体失真。
 *
 * 用法：
 *   node data/tools/classify-apply.cjs            # 校验 + 写出 labels 与统计
 *   node data/tools/classify-apply.cjs --check    # 只校验，不写
 *   node data/tools/classify-apply.cjs --sample 40 # 额外抽样打印，人工复核用
 */
'use strict';

const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..', '..');
const DATA = path.join(ROOT, 'data/external');
const DIR = path.join(DATA, 'classify');
const SRC = path.join(DATA, 'anno-1987.json');
const OUT = path.join(DATA, 'anno-1987-labels.json');

const CONF = new Set(['h', 'm', 'l']);
const TAGS = new Set(['空间解析几何', '考点库未覆盖', '大纲外', '题面残缺']);

function fail(msg) {
  console.error('✗ ' + msg);
  process.exit(1);
}
function argNum(flag, dflt) {
  const i = process.argv.indexOf(flag);
  if (i < 0) return dflt;
  const n = parseInt(process.argv[i + 1], 10);
  return Number.isFinite(n) && n > 0 ? n : dflt;
}
const CHECK_ONLY = process.argv.includes('--check');
const SAMPLE = argNum('--sample', 0);

if (!fs.existsSync(DIR)) fail('缺 data/external/classify/，先跑 data/tools/classify-prep.cjs');
const src = JSON.parse(fs.readFileSync(SRC, 'utf8'));
const catalog = JSON.parse(fs.readFileSync(path.join(DIR, 'catalog.json'), 'utf8'));
const kpById = new Map(catalog.map((k) => [k.id, k]));
const qById = new Map(src.qs.map((q) => [q.i, q]));

const batches = fs
  .readdirSync(DIR)
  .filter((f) => /^batch-\d+\.json$/.test(f))
  .sort();
if (!batches.length) fail('没有 batch 文件');

const errors = [];
const labels = {};
let rowCount = 0;

for (const bf of batches) {
  const no = bf.slice(6, 8);
  const outFile = path.join(DIR, 'out-' + no + '.txt');
  const batch = JSON.parse(fs.readFileSync(path.join(DIR, bf), 'utf8'));
  if (!fs.existsSync(outFile)) {
    errors.push('缺 ' + path.basename(outFile) + '（' + batch.length + ' 题未判）');
    continue;
  }
  const lines = fs
    .readFileSync(outFile, 'utf8')
    .split('\n')
    .map((s) => s.trim())
    .filter(Boolean);

  if (lines.length !== batch.length) {
    errors.push(outFile.slice(DIR.length + 1) + ' 行数 ' + lines.length + ' ≠ 题数 ' + batch.length);
  }

  const seen = new Set();
  lines.forEach((line, idx) => {
    rowCount++;
    const t = line.split(/\s+/);
    const where = path.basename(outFile) + ':' + (idx + 1);
    if (t.length < 3) return errors.push(where + ' 字段不足：' + line);
    const [iStr, kp] = t;
    const i = parseInt(iStr, 10);
    if (!Number.isFinite(i)) return errors.push(where + ' 题号不是整数：' + iStr);
    const q = qById.get(i);
    if (!q) return errors.push(where + ' 题号 ' + i + ' 不在库里');
    if (seen.has(i)) return errors.push(where + ' 题号 ' + i + ' 重复');
    seen.add(i);
    if (labels[i]) return errors.push(where + ' 题号 ' + i + ' 在别的批次出现过');

    if (kp === '-') {
      // 未判题只要求原因标签；置信度可写可不写（`- 大纲外` 与 `- l 大纲外` 都收）
      const tag = t[t.length - 1];
      if (!TAGS.has(tag)) return errors.push(where + ' 未判题原因标签不合法：' + line);
      // 未判题不带置信度：它压根没判，记个 h/m/l 会把置信度分布算脏
      labels[i] = { k: null, c: null, why: tag };
      return;
    }
    const conf = t[2];
    if (!CONF.has(conf)) return errors.push(where + ' 置信度不是 h/m/l：' + conf);
    const k = kpById.get(kp);
    if (!k) return errors.push(where + ' 考点 id 不存在：' + kp);
    // 卷别至少要覆盖一个，一个都不沾说明判到别的科目去了。
    // 允许不完全覆盖：kp 库里有些考点按卷别拆成了两条（如「幂级数的和函数」只有数一那条），
    // 一道数一+数三的题必然只能落到其中一条。这种情况记下来，统计时只计覆盖到的卷别。
    const miss = q.p.filter((p) => k.s.indexOf(p) < 0);
    if (miss.length === q.p.length) {
      return errors.push(where + ' 考点 ' + k.n + ' 卷别 ' + k.s + ' 与题目 数学' + q.p.join(',') + ' 完全不相交');
    }
    labels[i] = miss.length ? { k: kp, c: conf, m: miss } : { k: kp, c: conf };
  });
}

const missing = src.qs.filter((q) => !labels[q.i]);
if (missing.length) {
  errors.push(missing.length + ' 道题没有任何判定，例：' + missing.slice(0, 5).map((q) => q.i).join(','));
}

// ---- 人工复核后的覆盖 ----
// 分批判定难免有系统偏差（尤其「跨卷题遇上按卷拆分的考点」那批——考点库里
// 「幂级数和函数」「二阶常系数非齐次」「无穷小比较」这些都按卷别拆成了两条，
// 一道数一+数三的题本来就该同时挂两条）。复核结论写进 overrides.txt 再合并：
//   题号 考点id[+考点id...] 置信度
// 多 id 只在各 id 覆盖的卷别互不重叠时合法，否则会重复计题次。
const OV = path.join(DIR, 'overrides.txt');
if (fs.existsSync(OV)) {
  let n = 0;
  fs.readFileSync(OV, 'utf8')
    .split('\n')
    .map((s) => s.trim())
    .filter((s) => s && !s.startsWith('#'))
    .forEach((line, idx) => {
      const t = line.split(/\s+/);
      const where = 'overrides.txt:' + (idx + 1);
      if (t.length < 3) return errors.push(where + ' 字段不足：' + line);
      const i = parseInt(t[0], 10);
      const q = qById.get(i);
      if (!q) return errors.push(where + ' 题号不存在：' + t[0]);
      if (!CONF.has(t[2])) return errors.push(where + ' 置信度不是 h/m/l：' + t[2]);
      const ids = t[1].split('+').filter(Boolean);
      const covered = {};
      for (const id of ids) {
        const k = kpById.get(id);
        if (!k) return errors.push(where + ' 考点 id 不存在：' + id);
        const vols = q.p.filter((p) => k.s.indexOf(p) >= 0);
        if (!vols.length) return errors.push(where + ' 考点 ' + k.n + ' 与题目卷别不相交');
        vols.forEach((v) => {
          if (covered[v]) return errors.push(where + ' 两个考点都覆盖数学' + v + '，会重复计题次');
          covered[v] = 1;
        });
      }
      labels[i] = ids.length > 1 ? { k: ids, c: t[2] } : { k: ids[0], c: t[2] };
      n++;
    });
  if (n) console.log('· overrides.txt 覆盖了 ' + n + ' 题');
}

if (errors.length) {
  console.error('✗ 校验失败 ' + errors.length + ' 条');
  errors.slice(0, 40).forEach((e) => console.error('  ' + e));
  if (errors.length > 40) console.error('  …还有 ' + (errors.length - 40) + ' 条');
  process.exit(1);
}

// ---- 统计 ----
const rows = src.qs.map((q) => ({ q, lb: labels[q.i] }));
const labeled = rows.filter((r) => r.lb.k);
const unlabeled = rows.filter((r) => !r.lb.k);
const byConf = { h: 0, m: 0, l: 0 };
labeled.forEach((r) => { if (byConf[r.lb.c] !== undefined) byConf[r.lb.c]++; });
const byReason = {};
unlabeled.forEach((r) => (byReason[r.lb.why] = (byReason[r.lb.why] || 0) + 1));

const volKey = { '1': '1', '2': '2', '3': '3' };
const perKp = {};
let partialN = 0;
// 一道题可能挂多个考点（考点库按卷别拆分时），统一摊平成 [id, vol] 对
const kpVols = (q, lb) => {
  const ids = Array.isArray(lb.k) ? lb.k : [lb.k];
  const out = [];
  ids.forEach((id) => {
    const scope = kpById.get(id).s;
    q.p.filter((p) => scope.indexOf(p) >= 0).forEach((p) => out.push([id, p]));
  });
  if (out.length < q.p.length) partialN++;
  return out;
};
labeled.forEach(({ q, lb }) => {
  kpVols(q, lb).forEach(([id, p]) => {
    const slot = (perKp[id] = perKp[id] || { total: 0, byVol: { 1: 0, 2: 0, 3: 0 }, years: {} });
    slot.total++;
    slot.byVol[volKey[p]]++;
    const y = (slot.years[p] = slot.years[p] || {});
    y[q.y] = (y[q.y] || 0) + 1;
  });
});
// 只按题记一次的版本（一道题跨两卷时不重复计数），用于核对题量
const perKpOnce = {};
labeled.forEach(({ q, lb }) => {
  (Array.isArray(lb.k) ? lb.k : [lb.k]).forEach((id) => {
    perKpOnce[id] = (perKpOnce[id] || 0) + 1;
  });
});

const perYearSeats = {};
labeled.forEach(({ q }) => {
  q.p.forEach((p) => (perYearSeats[q.y] = perYearSeats[q.y] || { 1: 0, 2: 0, 3: 0 })[p]++);
});

console.log('✓ 校验通过：' + rowCount + ' 行，题 ' + src.qs.length + ' 道全覆盖');
console.log('  判出 ' + labeled.length + '（h ' + byConf.h + ' / m ' + byConf.m + ' / l ' + byConf.l + '）');
if (partialN) console.log('  其中 ' + partialN + ' 题落在按卷拆分的考点上，只计覆盖到的卷别');
console.log('  未判 ' + unlabeled.length + (unlabeled.length ? '：' + JSON.stringify(byReason) : ''));

// 每个考点的题量分布，找异常（某考点把半个库吸走，说明判题有系统性偏差）
const sorted = Object.entries(perKpOnce).sort((a, b) => b[1] - a[1]);
console.log('\n考点题量 top 12：');
sorted.slice(0, 12).forEach(([id, n]) => console.log('  ' + String(n).padStart(4) + '  ' + kpById.get(id).n));
const unused = catalog.filter((k) => !perKpOnce[k.id]);
console.log('没被判到的考点 ' + unused.length + ' 个：' + unused.map((k) => k.n).join('、'));

console.log('\n每年题次（应≈每卷 20-24）：');
Object.keys(perYearSeats)
  .sort()
  .forEach((y) => {
    const s = perYearSeats[y];
    console.log('  ' + y + '  数一 ' + s['1'] + ' / 数二 ' + s['2'] + ' / 数三 ' + s['3']);
  });

if (unlabeled.length) {
  console.log('\n未判题（逐条核对是不是真的大纲外）：');
  unlabeled.forEach(({ q, lb }) => console.log('  ' + q.y + ' 数学' + q.p.join(',') + ' [' + lb.why + '] ' + q.s.slice(0, 70).replace(/\n/g, ' ')));
}

if (SAMPLE > 0) {
  console.log('\n抽样 ' + SAMPLE + ' 条：');
  const pool = labeled.slice();
  for (let n = 0; n < Math.min(SAMPLE, pool.length); n++) {
    const j = n + Math.floor((pool.length - n) * 0.6180339887 * ((n % 7) + 1) / 8) % (pool.length - n);
    const r = pool.splice(Math.min(j, pool.length - 1), 1)[0];
    console.log('  ' + r.q.y + ' 数学' + r.q.p.join(',') + ' ' + r.q.t + ' → ' + (Array.isArray(r.lb.k) ? r.lb.k : [r.lb.k]).map(function (x) { return kpById.get(x).n; }).join(' + ') + ' (' + r.lb.c + ')');
    console.log('     ' + r.q.s.slice(0, 100).replace(/\n/g, ' '));
  }
}

if (CHECK_ONLY) {
  console.log('\n--check 模式，未写文件');
  process.exit(0);
}

const payload = {
  meta: {
    from: src.meta.from,
    to: src.meta.to,
    total: src.qs.length,
    labeled: labeled.length,
    unlabeled: unlabeled.length,
    byConf,
    byReason,
    built: new Date().toISOString().slice(0, 10),
    source: 'data/external/all_questions.json',
    method: '题面逐题判定（LLM 分批，规范见 data/classify/INSTRUCTIONS.md），未使用 archive 自带的兜底章节标签',
  },
  labels,
  stats: perKp,
};
fs.writeFileSync(OUT, JSON.stringify(payload));
console.log('\n✓ ' + path.relative(ROOT, OUT) + '  ' + labeled.length + ' 条判定  ' + Math.round(fs.statSync(OUT).size / 1024) + ' KB');

#!/usr/bin/env node
/**
 * 1987-2008 archive 段按考点分批判题的前置脚本。
 *
 * 为什么需要它：archive 段自带的 kps/chapter 是兜底标签（477/1273 一律判成
 * 「函数、极限、连续」，连空间解析几何、二重积分都往里塞），不能当考点用。
 * 所以只能从题面自己判。判题交给分批的 LLM，本脚本只负责把料备齐：
 *   - 考点库的紧凑目录（判定时唯一允许使用的 id 集合）
 *   - 按年份顺序切成的批次文件，每批带完整题面
 *
 * 用法：node data/tools/classify-prep.cjs [--size 127]
 * 产物：data/external/classify/{catalog.json,batch-NN.json}
 */
'use strict';

const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..', '..');
const DATA = path.join(ROOT, 'data/external');
const SRC = path.join(DATA, 'anno-1987.json');
const OUT = path.join(DATA, 'classify');

function fail(msg) {
  console.error('✗ ' + msg);
  process.exit(1);
}

function argNum(flag, dflt) {
  const i = process.argv.indexOf(flag);
  if (i < 0) return dflt;
  const n = parseInt(process.argv[i + 1], 10);
  if (!Number.isFinite(n) || n <= 0) fail(flag + ' 需要一个正整数');
  return n;
}

if (!fs.existsSync(SRC)) fail('缺 anno-1987.json（data/external/）');
const src = JSON.parse(fs.readFileSync(SRC, 'utf8'));
if (!Array.isArray(src.kps) || !Array.isArray(src.qs)) fail('anno-1987.json 结构不对');

// 目录只留判题要用的字段。hint 是「标准思路」首段，用来区分同章近义考点。
const catalog = src.kps.map((k) => ({
  id: k.id,
  n: k.name,
  p: k.part,
  c: k.chapMain,
  s: k.scope,
  h: k.hint,
}));

// 只有库里的 id 能用，判错一个 id 全表就脏了，所以前置校验一次。
const ids = new Set(catalog.map((k) => k.id));
if (ids.size !== catalog.length) fail('考点 id 有重复');

const qs = src.qs
  .map((q) => ({
    i: q.i,
    y: q.y,
    p: q.p,
    t: q.t,
    s: q.s,
    ...(q.o ? { o: q.o } : {}),
  }))
  .sort((a, b) => a.y - b.y || a.i - b.i);

if (qs.length !== src.meta.total) {
  fail('题目数对不上：qs=' + qs.length + ' meta=' + src.meta.total);
}
const bad = qs.filter((q) => !q.s || !q.s.trim());
if (bad.length) fail(bad.length + ' 道题没有题面，无法判题');

fs.mkdirSync(OUT, { recursive: true });
fs.writeFileSync(path.join(OUT, 'catalog.json'), JSON.stringify(catalog));

const SIZE = argNum('--size', 127);
let n = 0;
for (let i = 0; i < qs.length; i += SIZE) {
  n++;
  const no = String(n).padStart(2, '0');
  fs.writeFileSync(path.join(OUT, 'batch-' + no + '.json'), JSON.stringify(qs.slice(i, i + SIZE)));
}

const yr = [qs[0].y, qs[qs.length - 1].y];
console.log('✓ 考点目录 ' + catalog.length + ' 个 → data/classify/catalog.json');
console.log('✓ 题目 ' + qs.length + ' 道 / ' + yr[0] + '-' + yr[1] + '，切 ' + n + ' 批，每批 ≤' + SIZE);
for (let k = 1; k <= n; k++) {
  const no = String(k).padStart(2, '0');
  const b = JSON.parse(fs.readFileSync(path.join(OUT, 'batch-' + no + '.json'), 'utf8'));
  console.log('   batch-' + no + '  ' + b.length + ' 题  ' + b[0].y + '–' + b[b.length - 1].y);
}

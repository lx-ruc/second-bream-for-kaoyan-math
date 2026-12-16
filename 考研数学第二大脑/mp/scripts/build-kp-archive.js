/**
 * 把 1987-2008 的逐题考点判定（anno-1987-labels.json）压成小程序能直接用的
 * 「逐考点 × 卷别 × 年份」计数，写到 data/kp-archive.js。
 *
 * 为什么单独一个文件：data/kp.js 是 2009-2026 的出场记录，由 build_data.py 生成。
 * archive 段是另一套语料、另一套标注来源（题面逐题判定），混进 kp.js 会让
 * 「1224 题次」这个已经对平过的等式失效。分开放，utils/engine.js 要用时再取。
 *
 * 用法：node scripts/build-kp-archive.js
 */
'use strict';

const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const ANNO_BASE = path.resolve(ROOT, '../../data/external');
const LABELS = path.join(ANNO_BASE, 'anno-1987-labels.json');
const ANNO = path.join(ANNO_BASE, 'anno-1987.json');
const OUT = path.join(ROOT, 'data/kp-archive.js');

function fail(msg) {
  console.error('✗ ' + msg);
  process.exit(1);
}

if (!fs.existsSync(LABELS)) fail('缺 anno-1987-labels.json，先跑 scripts/classify-apply.cjs');
if (!fs.existsSync(ANNO)) fail('缺 anno-1987.json，取不到卷别与年份');

const lab = JSON.parse(fs.readFileSync(LABELS, 'utf8'));
const anno = JSON.parse(fs.readFileSync(ANNO, 'utf8'));
const KPS = require(path.join(ROOT, 'data/kp.js')).nodes;
const KP_BY_ID = new Map(KPS.map((k) => [k.id, k]));
const DEC = require(path.join(ROOT, 'data/decade.js'));

const known = new Set(KPS.map((k) => k.id));
const qById = new Map(anno.qs.map((q) => [q.i, q]));

const kps = {};
let seats = 0;
let unlabeledSeats = 0;
let partialSeats = 0;
const bad = [];

for (const [qidStr, lb] of Object.entries(lab.labels)) {
  const q = qById.get(parseInt(qidStr, 10));
  if (!q) {
    bad.push('题号 ' + qidStr + ' 不在 anno-1987.json');
    continue;
  }
  if (!lb.k) {
    unlabeledSeats += q.p.length;
    continue;
  }
  // 一道题可以挂多个考点：考点库把同一个考点按卷别拆成两条时，两个 id 各管自己那一卷
  const ids = Array.isArray(lb.k) ? lb.k : [lb.k];
  for (const id of ids) {
    if (!known.has(id)) bad.push('题号 ' + qidStr + ' → 考点 ' + id + ' 不在 kp.js');
  }
  if (bad.length) continue;
  const hitVols = new Set();
  for (const id of ids) {
    const scope = KP_BY_ID.get(id).scope;
    const slot = (kps[id] = kps[id] || {});
    for (const p of q.p) {
      if (scope.indexOf(p) < 0) continue;
      const s = (slot[p] = slot[p] || { t: 0, f: q.y, l: q.y, y: {} });
      s.t++;
      s.y[q.y] = (s.y[q.y] || 0) + 1;
      if (q.y < s.f) s.f = q.y;
      if (q.y > s.l) s.l = q.y;
      hitVols.add(p);
      seats++;
    }
  }
  // 有卷别没被任何 id 接住：题次会少记，单独计数，不藏
  partialSeats += q.p.length - hitVols.size;
}

if (bad.length) fail(bad.length + ' 条判定有问题：' + bad.slice(0, 5).join('；'));
if (anno.qs.length !== lab.meta.total) fail('题目数对不上：anno ' + anno.qs.length + ' / labels ' + lab.meta.total);

// archive 全库题次必须由「已判 + 未判」正好分完，否则说明有题被静默丢掉
if (seats + unlabeledSeats + partialSeats !== DEC.archive.seats) {
  fail('题次不平：已判 ' + seats + ' + 未判 ' + unlabeledSeats + ' + 部分覆盖 ' + partialSeats +
    ' ≠ 全库 ' + DEC.archive.seats);
}
if (partialSeats) console.log('· ' + partialSeats + ' 个题次没有考点接住（跨卷题落到只覆盖单卷的考点上）');

const covered = KPS.filter((k) => kps[k.id]).length;
const out = {
  meta: {
    from: lab.meta.from,
    to: lab.meta.to,
    labeled: lab.meta.labeled,
    unlabeled: lab.meta.unlabeled,
    byConf: lab.meta.byConf,
    byReason: lab.meta.byReason,
    seats: seats,
    unlabeledSeats: unlabeledSeats,
    partialSeats: partialSeats,
    allSeats: DEC.archive.seats,
    kpsHit: covered,
    note: '1987-2008 逐题判定的考点计数。t=题次，y=逐年题次，f/l=首末年份。',
  },
  kps: kps,
};

fs.writeFileSync(OUT, 'module.exports=' + JSON.stringify(out) + ';\n');
console.log(
  '✓ ' + path.relative(ROOT, OUT) +
  '  考点 ' + covered + '/' + KPS.length +
  '  题次 ' + seats + '/' + DEC.archive.seats + '（未判 ' + unlabeledSeats + '，部分 ' + partialSeats + '）'
);
console.log('  置信度 h/m/l = ' + lab.meta.byConf.h + '/' + lab.meta.byConf.m + '/' + lab.meta.byConf.l);
if (covered < 60) console.log('  ⚠ 命中考点偏少，先看未判题清单');

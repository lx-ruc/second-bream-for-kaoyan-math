#!/usr/bin/env node
/**
 * 1987-2008 archive 段「答案 + 解析」生成的备料脚本。
 *
 * 输入：
 *   data/external/anno-1987.json          1273 道题（题面/选项）
 *   data/external/anno-1987-labels.json   逐题考点判定（100 考点 id）
 *   考研数学第二大脑/mp/data/kp.js                     100 个真题考点（章归属）
 *   考研数学第二大脑/mp/data/syllabus.js               官方考纲（22 章 / 241 个原子考点）
 *   考研数学第二大脑/mp/data/syllabus-kp-map.js        大纲原子考点 ↔ 真题考点 人工映射表
 *
 * 产出：
 *   data/external/sol-work/atoms.json     241 个官方大纲原子考点目录
 *   data/external/sol-work/input.json     1273 道题 + 每题各卷可选的大纲原子考点
 *
 * 硬约束：解析只能使用大纲原子考点（syllabus.js 原文），不允许自造知识点。
 * 候选范围：优先用 syllabus-kp-map.js 的人工映射（真题考点 → 大纲原子考点）；
 * 映射表没覆盖的少数真题考点，退到该考点同章的全部大纲原子考点（仍属大纲原文）。
 */
'use strict';

const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..', '..');
const REPO = ROOT;
const DATA = path.join(ROOT, 'data', 'external');
const WORK = path.join(DATA, 'sol-work');
const KP_PATH = path.join(REPO, '考研数学第二大脑', 'mp', 'data', 'kp.js');
const SYL_PATH = path.join(REPO, '考研数学第二大脑', 'mp', 'data', 'syllabus.js');
const MAP_PATH = path.join(REPO, '考研数学第二大脑', 'mp', 'data', 'syllabus-kp-map.js');

const VOL_EXAM = { '1': '数一', '2': '数二', '3': '数三' };

// 真题树章名 → 大纲章名（去掉「一、」序号后仍不一致的，人工核对，不做模糊匹配）
const CHAP_ALIAS = {
  '矩阵的特征值与特征向量': '矩阵的特征值和特征向量',
  '多维随机变量及其分布': '多维随机变量的分布',
  '向量代数与空间解析几何': '向量代数和空间解析几何',
  '向量': '向量代数和空间解析几何',
  '参数估计与假设检验': '参数估计',
};

function fail(msg) {
  console.error('✗ ' + msg);
  process.exit(1);
}

function splitAtoms(text) {
  return String(text || '')
    .split(/[；;]/)
    .map((s) => s.trim())
    .filter(Boolean);
}

function stripNo(title) {
  return String(title || '').replace(/^[一二三四五六七八九十]+、/, '').trim();
}

/* ---------------- 1. 官方大纲原子考点（与 syllabus-tree.js 的 atoms() 同规则） ---------------- */
const SYL = require(SYL_PATH);
const atoms = [];
const atomById = {};
const atomsByExamChap = {}; // `${exam}|${code}` -> [atomId]
const codeByExamChapName = {}; // `${exam}|${章名(去序号)}` -> [code]

(SYL.chapters || []).forEach((c) => {
  let seq = 0;
  (c.pointsCommon || []).forEach((entry) => {
    splitAtoms(entry).forEach((text) => {
      seq += 1;
      const a = { id: c.code + '-' + seq, code: c.code, text, kind: 'common', exams: (c.exams || []).slice() };
      atoms.push(a);
      atomById[a.id] = a;
    });
  });
  ['1', '2', '3'].forEach((v) => {
    const exam = VOL_EXAM[v];
    let s = 0;
    (((c.pointsByExam || {})[exam]) || []).forEach((entry) => {
      splitAtoms(entry).forEach((text) => {
        s += 1;
        const a = { id: c.code + '-S' + v + '-' + s, code: c.code, text, kind: 'exam', exams: [exam] };
        atoms.push(a);
        atomById[a.id] = a;
      });
    });
  });
  ['1', '2', '3'].forEach((v) => {
    const exam = VOL_EXAM[v];
    if (!(c.exams || []).includes(exam)) return;
    const key = exam + '|' + c.code;
    atomsByExamChap[key] = atoms.filter((a) => a.code === c.code && a.exams.includes(exam)).map((a) => a.id);
    const bare = stripNo((c.titles || {})[exam] || (c.titles || {})['数一'] || '');
    (codeByExamChapName[exam + '|' + bare] = codeByExamChapName[exam + '|' + bare] || []).push(c.code);
  });
});

/* ---------------- 2. 人工映射：真题考点 → 大纲原子考点（按卷别） ---------------- */
const MAP = require(MAP_PATH);
const kpToAtoms = {}; // `${kpId}|${vol}` -> [atomId]
Object.keys(MAP || {}).forEach((atomId) => {
  const a = atomById[atomId];
  if (!a) return; // 映射表里可能有历史遗留 id，忽略
  (MAP[atomId] || []).forEach((item) => {
    const m = String(item || '').match(/^([A-Za-z0-9]+)(?:@([123]))?$/);
    if (!m) return;
    const kp = m[1];
    const vols = m[2] ? [m[2]] : ['1', '2', '3'];
    vols.forEach((v) => {
      if (!a.exams.includes(VOL_EXAM[v])) return;
      const key = kp + '|' + v;
      (kpToAtoms[key] = kpToAtoms[key] || []).push(atomId);
    });
  });
});
Object.keys(kpToAtoms).forEach((k) => {
  kpToAtoms[k] = Array.from(new Set(kpToAtoms[k]));
});

/* ---------------- 3. 题与考点 ---------------- */
const anno = JSON.parse(fs.readFileSync(path.join(DATA, 'anno-1987.json'), 'utf8'));
const labels = JSON.parse(fs.readFileSync(path.join(DATA, 'anno-1987-labels.json'), 'utf8')).labels;
const KP = require(KP_PATH);
const kpById = {};
KP.nodes.forEach((n) => { kpById[n.id] = n; });

function chapterAtomsFor(kpId, vol, exam) {
  const node = kpById[kpId];
  if (!node) return [];
  const chapName = (node.chap || {})[vol];
  if (!chapName) return [];
  const bare = CHAP_ALIAS[chapName] || chapName;
  const codes = codeByExamChapName[exam + '|' + bare] || [];
  const out = [];
  codes.forEach((code) => {
    (atomsByExamChap[exam + '|' + code] || []).forEach((id) => out.push(id));
  });
  return out;
}

let fallbackCount = 0;
const items = [];
const problems = [];
const inputById = {};

for (const q of anno.qs) {
  const lb = labels[q.i];
  if (!lb || !lb.k) {
    problems.push('题 ' + q.i + ' 没有考点标签');
    continue;
  }
  const kpIds = Array.isArray(lb.k) ? lb.k : [lb.k];
  const atomsByPaper = {};
  const allowed = new Set();
  for (const vol of q.p) {
    const exam = VOL_EXAM[vol];
    const hits = kpIds.filter((id) => {
      const n = kpById[id];
      return n && String(n.scope || '').indexOf(vol) >= 0;
    });
    if (!hits.length) {
      problems.push('题 ' + q.i + ' 卷 ' + vol + ' 找不到覆盖该卷的考点（' + kpIds.join(',') + '）');
      continue;
    }
    let cand = [];
    hits.forEach((id) => {
      cand = cand.concat(kpToAtoms[id + '|' + vol] || []);
    });
    cand = Array.from(new Set(cand));
    if (!cand.length) {
      fallbackCount += 1;
      hits.forEach((id) => { cand = cand.concat(chapterAtomsFor(id, vol, exam)); });
      cand = Array.from(new Set(cand));
    }
    if (!cand.length) {
      problems.push('题 ' + q.i + ' 卷 ' + vol + ' 没有任何大纲原子考点候选（' + hits.join(',') + '）');
      continue;
    }
    atomsByPaper[vol] = cand;
    cand.forEach((id) => allowed.add(id));
  }

  const item = {
    i: q.i,
    y: q.y,
    p: q.p,
    n: q.n || {},
    t: q.t,
    s: q.s,
    ...(q.o ? { o: q.o } : {}),
    label: kpIds,
    atomsByPaper,
    allowed: Array.from(allowed),
  };
  items.push(item);
  inputById[q.i] = item;
}

if (problems.length) {
  console.error('✗ 备料失败 ' + problems.length + ' 条');
  problems.slice(0, 20).forEach((p) => console.error('  ' + p));
  process.exit(1);
}

fs.mkdirSync(WORK, { recursive: true });
const catalog = {};
atoms.forEach((a) => { catalog[a.id] = { text: a.text, code: a.code, kind: a.kind, exams: a.exams }; });
fs.writeFileSync(path.join(WORK, 'atoms.json'), JSON.stringify(catalog, null, 1), 'utf8');
fs.writeFileSync(path.join(WORK, 'input.json'), JSON.stringify({
  meta: {
    from: 1987,
    to: 2008,
    total: items.length,
    atoms: atoms.length,
    syllabusVersion: (SYL.meta || {}).version,
    syllabusBasis: (SYL.meta || {}).basis,
    fallbackChapterAtoms: fallbackCount,
    sys: 'data/external/anno-1987-labels.json + 考研数学第二大脑/mp/data/syllabus.js',
  },
  items,
}, null, 1), 'utf8');

console.log('✓ ' + items.length + ' 题 / 大纲原子考点 ' + atoms.length + ' 个');
console.log('✓ 章兜底候选（映射表未覆盖的卷）: ' + fallbackCount + ' 题·卷');
const dist = {};
items.forEach((it) => { const k = it.allowed.length; dist[k] = (dist[k] || 0) + 1; });
console.log('  候选数分布:', JSON.stringify(dist));

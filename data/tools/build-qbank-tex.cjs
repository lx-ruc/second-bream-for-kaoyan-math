#!/usr/bin/env node
/**
 * 生成网页端用的「LaTeX 原文」旁路数据：data/external/qbank-tex.json + 分卷
 *
 * 网页端（真题档案室，v2/src/qbank.html → v2/dist/真题档案室.html）用内嵌 MathJax 排版，
 * 需要原始 LaTeX；小程序题库 qbank.js 里的 stem/answer/solution 是为 WXML 转好的 Unicode 纯文本。
 * 两侧题目 id 一致（新库 id：1–2334），所以直接从新库源取 LaTeX 原文、按题目 id 对上：
 *   data/external/zhenti-jsonlib/题目+答案.json            1987–2026 共 2282 题（带答案与解析）
 *   data/external/zhenti-jsonlib/2027_考研数学真题_扫描.json 2027 共 52 题（无答案无解析）
 * 题目在哪些卷里出现、以及图片占位文案（如「[图：描述]」），从已构建的分卷题库读取：
 *   data/external/qbank-by-chapter/数学{一,二,三}.json
 *
 * 文本整理：
 *   - \answerblank / \choiceblank → 横线 / （ ）（区分是否处于 $...$ 数学模式内，避免嵌套 $）
 *   - Markdown 图片 ![](url) → 文字占位 [图] / [图：alt]
 *   - \lim / \limsup / \liminf 补 \limits（行内也把下标排在正下方）
 *   - 解析按「分析 → 方法 → 段落」重组：多问加 (1)/(2)，多解法加（法一）（法二）
 *   - 2027 无答案/解析：answer/solution 留空串（网页端按 pending 显示占位）
 *
 * 输出（与题目 id 一一对应）：
 *   data/external/qbank-tex.json                  三卷合并
 *   data/external/qbank-tex/数学一.json 等        分卷 { byId: { id: {stem, options, answer, solution} } }
 *
 * 用法：node data/tools/build-qbank-tex.cjs
 */
'use strict';

const fs = require('fs');
const path = require('path');
const { forceLimLimits } = require('./lib/jj-text.cjs');

const ROOT = path.resolve(__dirname, '..', '..');
const DATA = path.join(ROOT, 'data', 'external');
const SRC = path.join(DATA, 'zhenti-jsonlib');
const CHAPTER_DIR = path.join(DATA, 'qbank-by-chapter');
const OUT_DIR = DATA;
const BUILT = '2026-12-21';

const PAPERS = [
  { pk: '1', name: '数学一', src: '数学一.json' },
  { pk: '2', name: '数学二', src: '数学二.json' },
  { pk: '3', name: '数学三', src: '数学三.json' },
];
const METHOD_ORD = ['一', '二', '三', '四', '五', '六', '七', '八', '九'];

function fail(msg) {
  console.error('✗ ' + msg);
  process.exit(1);
}

function readJson(p) {
  if (!fs.existsSync(p)) fail('缺少文件：' + p);
  return JSON.parse(fs.readFileSync(p, 'utf8'));
}

/* ---------------- LaTeX 文本整理 ---------------- */

function replaceFigures(s) {
  return String(s || '')
    .replace(/\r\n/g, '\n')
    .replace(/!\[([^\]]*)\]\(([^)]+)\)/g, (m, alt) => {
      const a = String(alt || '').trim();
      return a ? '[图：' + a + ']' : '[图]';
    });
}

/**
 * 填空占位宏 \answerblank / \choiceblank → 可排版的空位。
 * 同一个宏可能出现在 $...$ 里（如 `$x=\answerblank$`），也可能在正文里：
 * 数学模式内插裸 LaTeX，正文里插带 $ 的行内公式，避免嵌套 $ 把公式切坏。
 */
function fillBlanks(src) {
  const s = String(src || '');
  let out = '';
  let inMath = false;
  let i = 0;
  while (i < s.length) {
    const c = s[i];
    if (c === '\\') {
      const rest = s.slice(i);
      let tok = null;
      let rep = '';
      if (rest.startsWith('\\answerblank')) {
        tok = '\\answerblank';
        rep = inMath ? '\\underline{\\qquad}' : '$\\underline{\\qquad\\quad}$';
      } else if (rest.startsWith('\\choiceblank')) {
        tok = '\\choiceblank';
        rep = inMath ? '(\\quad)' : '$(\\quad)$';
      }
      if (tok) {
        out += rep;
        i += tok.length;
        continue;
      }
      // 其它控制序列整体跳过（含 \$ 的转义判断交给下面的转义计数）
      out += c;
      i += 1;
      continue;
    }
    if (c === '$') {
      let bs = 0;
      for (let j = i - 1; j >= 0 && s[j] === '\\'; j--) bs += 1;
      if (bs % 2 === 0) inMath = !inMath;
      out += c;
      i += 1;
      continue;
    }
    out += c;
    i += 1;
  }
  return out;
}

/** 题干/选项/答案/解析统一入口：图片占位 → 填空宏 → \lim\limits。 */
function texText(s) {
  return forceLimLimits(fillBlanks(replaceFigures(s)));
}

/** 题干预处理后追加小问（(1)(2)…）与配图占位。 */
function stemTex(q, plainStem) {
  let stem = texText(q.stem);
  if (Array.isArray(q.sub_questions)) {
    for (const sq of q.sub_questions) {
      const label = sq.label ? String(sq.label).trim() : '';
      const body = texText(sq.stem);
      if (!body && !label) continue;
      stem += '\n\n' + (label ? label + ' ' : '') + body;
    }
  }
  // 图片文件全缺失：分卷题库已按旧库描述落成 [图：…] / [图]，这里沿用同一个占位
  const plain = String(plainStem || '');
  if (!/\[图/.test(stem)) {
    const m = plain.match(/\[图(?:：[^\]]*)?\]/g);
    if (m && m.length) stem += '\n\n' + m[m.length - 1];
  }
  return stem;
}

function optionsTex(q) {
  const src = q.options || {};
  const out = {};
  for (const k of ['A', 'B', 'C', 'D']) {
    if (src[k]) out[k] = texText(src[k]);
  }
  return out;
}

function answerTex(q) {
  if (q.year === 2027 || q.answer === undefined || q.answer === null) return '';
  if (Array.isArray(q.answer)) {
    const items = q.answer.map((x) => texText(x));
    if (items.length === 1) return items[0];
    if (q.type === '填空题') return items.join('；');
    return items.map((x, i) => '(' + (i + 1) + ') ' + x).join('；');
  }
  return texText(q.answer);
}

function solutionTex(q) {
  if (q.year === 2027 || !Array.isArray(q.analysis) || !q.analysis.length) return '';
  const multiPart = q.analysis.length > 1;
  const parts = q.analysis.map((a, ai) => {
    const methods = Array.isArray(a.methods) ? a.methods : [];
    const segs = methods.map((m, mi) => {
      const blocks = (Array.isArray(m.blocks) ? m.blocks : [])
        .map((b) => (b.type === 'image' ? '[图]' : texText(b.text || '')))
        .filter((x) => String(x).trim());
      let body = blocks.join('\n\n');
      if (m.title) {
        const title = texText(m.title);
        body = title + '\n' + body;
      }
      if (methods.length > 1) body = '（法' + (METHOD_ORD[mi] || mi + 1) + '）' + body;
      return body;
    });
    let seg = segs.join('\n\n');
    if (multiPart) {
      const num = String(a.index || ai + 1);
      const already = new RegExp('^\\s*[（(]\\s*' + num + '\\s*[)）]').test(seg);
      if (!already) seg = '(' + num + ') ' + seg;
    }
    return seg;
  });
  return parts.join('\n\n');
}

/* ---------------- 主流程 ---------------- */

function main() {
  const oldSrc = readJson(path.join(SRC, '题目+答案.json'));
  const newSrc = readJson(path.join(SRC, '2027_考研数学真题_扫描.json'));
  if (!Array.isArray(oldSrc) || !Array.isArray(newSrc)) fail('zhenti-jsonlib 数据格式不对（应为数组）');
  const rawById = new Map();
  for (const q of oldSrc.concat(newSrc)) {
    if (!q || !Number.isSafeInteger(q.id)) fail('源题目缺 id');
    if (rawById.has(q.id)) fail('源题目 id 重复：' + q.id);
    if (!q.answer || !Array.isArray(q.analysis) || !q.analysis.length) {
      if (q.year !== 2027) fail('题目 ' + q.id + ' 缺答案或解析');
    }
    rawById.set(q.id, q);
  }
  console.log('· 源题目 ' + rawById.size + ' 道（1987–2026 ' + oldSrc.length + ' + 2027 ' + newSrc.length + '）');

  const papersOut = {};
  const counts = {};
  for (const p of PAPERS) {
    const bank = readJson(path.join(CHAPTER_DIR, p.src));
    const byId = {};
    let n = 0;
    let pending = 0;
    for (const ch of bank.chapters || []) {
      for (const kp of ch.kps || []) {
        for (const yr of kp.years || []) {
          for (const pq of yr.questions || []) {
            if (byId[pq.id]) fail('卷 ' + p.pk + ' 题目 id 重复：' + pq.id);
            const q = rawById.get(pq.id);
            if (!q) fail('卷 ' + p.pk + ' 题目 ' + pq.id + ' 在 zhenti-jsonlib 里找不到');
            if (q.year !== pq.year) fail('题目 ' + pq.id + ' 年份不一致：源 ' + q.year + ' / 题库 ' + pq.year);
            byId[pq.id] = {
              stem: stemTex(q, pq.stem),
              options: optionsTex(q),
              answer: answerTex(q),
              solution: solutionTex(q),
            };
            n += 1;
            if (q.year === 2027) pending += 1;
          }
        }
      }
    }
    papersOut[p.name] = { byId };
    counts[p.pk] = { questions: n, pending };
    console.log('· ' + p.name + '：' + n + ' 题（其中 2027 无答案 ' + pending + ' 题）');
  }

  const combined = {
    meta: {
      title: '考研数学真题题库（1987–2027）· LaTeX 原文（网页端 MathJax 排版用）',
      built: BUILT,
      format: '中文 + $...$ / $$...$$ 定界 LaTeX；\\lim 已补 \\limits；空位宏已换成横线 / （ ）',
      counts: counts,
      note: '由 build-qbank-tex.cjs 从 zhenti-jsonlib 生成，题目 id 与 qbank-by-chapter / 小程序题库一致；2027 题 answer/solution 为空串',
    },
    papers: papersOut,
  };
  fs.mkdirSync(OUT_DIR, { recursive: true });
  const outFile = path.join(OUT_DIR, 'qbank-tex.json');
  fs.writeFileSync(outFile, JSON.stringify(combined), 'utf8');
  console.log('✓ ' + outFile + '  ' + (fs.statSync(outFile).size / 1024).toFixed(0) + ' KB');
  const splitDir = path.join(OUT_DIR, 'qbank-tex');
  fs.mkdirSync(splitDir, { recursive: true });
  for (const p of PAPERS) {
    const f = path.join(splitDir, p.name + '.json');
    fs.writeFileSync(f, JSON.stringify(papersOut[p.name]), 'utf8');
    console.log('✓ ' + f + '  ' + Object.keys(papersOut[p.name].byId).length + ' 题  ' + (fs.statSync(f).size / 1024).toFixed(0) + ' KB');
  }
}

main();

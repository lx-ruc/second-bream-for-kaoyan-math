#!/usr/bin/env node
/**
 * 生成网页预览用的「LaTeX 原文」旁路数据：data/external/qbank-tex.json
 *
 * 题库 JSON（build-qbank-by-chapter.cjs 的产物）里的 stem/options/answer/solution 是
 * 转成 Unicode 的纯文本，便于小程序 WXML <text> 直接显示，但公式排版只是线性写法
 * （如 e^(y + az)、√(4 − x² − y²)、(∂ z)/(∂ x)）。
 * 网页预览用 MathJax 排版，需要原始 LaTeX，所以这里从同一批源数据取回 LaTeX 原文：
 *   1987–2008：anno-1987.json（题干/选项）+ anno-1987-solutions.json（答案/解析）
 *   2009–2026：all_questions.json（题干/选项）+ v2/data/jj.json 与 v2/raw/jj（答案/解析）
 * 统一整理成「中文 + $...$ 定界 LaTeX」的文本，与 qbank 的题目 id 一一对应。
 *
 * 输出：
 *   data/external/qbank-tex.json                  三卷合并
 *   data/external/qbank-tex/数学一.json 等        分卷
 *
 * 用法：node data/tools/build-qbank-tex.cjs
 */
'use strict';

const fs = require('fs');
const path = require('path');
const { forceLimLimits, wrapBareMath, texBalanceIssue } = require('./lib/jj-text.cjs');

const ROOT = path.resolve(__dirname, '..', '..');
const DATA = path.join(ROOT, 'data', 'external');
const BRAIN = path.join(ROOT, '考研数学第二大脑');
const OUT_DIR = DATA;
const BUILT = '2026-12-18';

const PAPERS = [
  { pk: '1', name: '数学一' },
  { pk: '2', name: '数学二' },
  { pk: '3', name: '数学三' },
];
const TRUNCATED_ANS_NOTE = '…（答案原数据截断于 200 字，完整内容见解析）';
const BROKEN_TAIL_RE = /[\^_\\]\s*$/;

function fail(msg) {
  console.error('✗ ' + msg);
  process.exit(1);
}

function readJson(p) {
  return JSON.parse(fs.readFileSync(p, 'utf8'));
}

/* ---------------- 文本整理（与 build-qbank-by-chapter.cjs 同源的判定规则） ---------------- */

function replaceFigures(s) {
  return String(s || '')
    .replace(/\r\n/g, '\n')
    .replace(/!\[([^\]]*)\]\(([^)]+)\)/g, (m, alt) => {
      const a = String(alt || '').trim();
      return a ? '[图：' + a + ']' : '[图]';
    });
}

function hasMathDelimiter(s) {
  return /\$/.test(s) || /(^|[^\\])\\\(/.test(s) || /(^|[^\\])\\\[/.test(s);
}

/** 混合文本（题干/选项/1987–2008 答案）：已有 $...$ 或 \(...\) 定界符则原样保留，否则按 CJK 切分补定界符。 */
function texMixed(s) {
  const src = replaceFigures(s);
  const forced = forceLimLimits(src);
  return hasMathDelimiter(src) ? forced : wrapBareMath(forced);
}

/** 裸 LaTeX 混排文本（2009–2026 答案/解析）：先补 $...$ 定界符。 */
function texBare(s) {
  return wrapBareMath(forceLimLimits(replaceFigures(s)));
}

function texDelimited(s) {
  return forceLimLimits(replaceFigures(s));
}

function isBrokenTex(inner) {
  return !!texBalanceIssue(inner) || BROKEN_TAIL_RE.test(inner);
}

/**
 * 2009–2026 答案：个别 jj 答案在 200 字处截断，可能把花括号/环境/^ 截成半截。
 * 逐段检查 $...$，遇到第一个残段就丢弃其后内容并补截断说明，避免 MathJax 原样吐出源码。
 */
function safeAnswer(raw, isBare) {
  const text = String(raw || '').replace(/\r\n/g, '\n');
  const wrapped = isBare
    ? texBare(text) + (text.length < 200 && /见$/.test(text) ? '解析' : '')
    : texMixed(text);
  if (text.length < 200) return wrapped;
  const segs = wrapped.split(/(\$[^$]*\$)/);
  let out = '';
  let broken = false;
  for (let i = 0; i < segs.length; i += 1) {
    const seg = segs[i];
    if (!seg) continue;
    if (i % 2 === 1 && isBrokenTex(seg.slice(1, -1))) {
      broken = true;
      break;
    }
    out += seg;
  }
  if (broken) {
    const prefix = out.replace(/[\s；;，,、]+$/, '');
    return (prefix ? prefix + ' ' : '') + TRUNCATED_ANS_NOTE;
  }
  return out;
}

// 1987–2008 的解析开头带「【大纲知识点】……」。去掉前缀，与 qbank 纯文本保持一致。
function stripSyllabusPrefix(solText, atomIds, atoms) {
  let s = String(solText || '').replace(/\r\n/g, '\n');
  if (!s.startsWith('【大纲知识点】')) return s;
  s = s.slice('【大纲知识点】'.length);
  const texts = (atomIds || []).map((id) => (atoms[id] ? atoms[id].text : id));
  const head = s.slice(0, 300);
  const firstDollar = head.indexOf('$');
  const nl = head.indexOf('\n');
  const period = head.indexOf('。');
  let cut = -1;
  if (nl >= 0 && (firstDollar < 0 || nl < firstDollar)) cut = nl + 1;
  else if (period >= 0 && (firstDollar < 0 || period < firstDollar)) cut = period + 1;
  if (cut > 0) return s.slice(cut).replace(/^\s+/, '');

  let pos = 0;
  for (const t of texts) {
    const idx = s.indexOf(t, pos);
    if (idx >= 0) pos = idx + t.length;
  }
  if (pos > 0) {
    let rest = s.slice(pos).replace(/^[\s。；;]+/, '');
    const plainAtom = texts.find((t) => rest.replace(/\$/g, '').startsWith(t));
    if (plainAtom) {
      const noDollar = rest.replace(/\$/g, '');
      const p = noDollar.indexOf('。');
      const n = noDollar.indexOf('\n');
      if (p >= 0 || n >= 0) {
        const idx = Math.min(p >= 0 ? p + 1 : Infinity, n >= 0 ? n + 1 : Infinity);
        let count = 0;
        let cut2 = rest.length;
        for (let k = 0; k < rest.length; k += 1) {
          if (rest[k] !== '$') {
            if (count === idx) { cut2 = k; break; }
            count += 1;
          }
        }
        rest = rest.slice(cut2).replace(/^\s+/, '');
      }
    }
    return rest;
  }
  return s;
}

/* ---------------- 读取 2009–2026 未截断答案（与 build-qbank-by-chapter.cjs 一致） ---------------- */

function loadRawAnswers() {
  const dir = path.join(BRAIN, 'v2', 'raw', 'jj');
  const map = new Map();
  if (!fs.existsSync(dir)) return map;
  const files = fs.readdirSync(dir).filter((f) => f.endsWith('.json'));
  for (const f of files) {
    let doc;
    try {
      doc = readJson(path.join(dir, f));
    } catch (e) {
      continue;
    }
    const content = doc && doc.content ? String(doc.content) : '';
    if (!content) continue;
    const matches = [];
    const re = /(\d{4})\s*·\s*第\s*(\d+)\s*题\s*题目（([^）]*)）/g;
    let m;
    while ((m = re.exec(content))) matches.push({ y: Number(m[1]), no: Number(m[2]), head: m[3], start: m.index, end: re.lastIndex });
    for (let i = 0; i < matches.length; i += 1) {
      const cur = matches[i];
      const segStart = cur.end;
      const segEnd = i + 1 < matches.length ? matches[i + 1].start : content.length;
      const seg = content.slice(segStart, segEnd);
      const ai = seg.indexOf('答案：');
      if (ai < 0) continue;
      const si = seg.indexOf('解析：', ai + 3);
      const ans = (si >= 0 ? seg.slice(ai + 3, si) : seg.slice(ai + 3)).trim();
      if (!ans) continue;
      const vm = cur.head.match(/数学([一二三])/);
      if (!vm) continue;
      const vol = { '一': '1', '二': '2', '三': '3' }[vm[1]];
      const key = vol + '|' + cur.y + '|' + cur.no;
      if (!map.has(key)) map.set(key, ans);
    }
  }
  return map;
}

function main() {
  const anno = readJson(path.join(DATA, 'anno-1987.json'));
  const solFile = readJson(path.join(DATA, 'anno-1987-solutions.json'));
  const allQuestions = readJson(path.join(DATA, 'all_questions.json'));
  const jjDocs = readJson(path.join(BRAIN, 'v2', 'data', 'jj.json')).docs;
  const rawAnswers = loadRawAnswers();
  const atoms = solFile.atoms || {};
  const solutions = solFile.qs || {};

  const byPaper = { '1': {}, '2': {}, '3': {} };
  let oldCount = 0;
  let newCount = 0;

  /* ---- 1987–2008 ---- */
  for (const q of anno.qs || []) {
    const sol = solutions[String(q.i)];
    if (!sol) fail('缺少 1987–2008 答案：#' + q.i);
    const opts = {};
    for (const [k, v] of Object.entries(q.o || {})) opts[k] = texMixed(v);
    const atomIds = sol.atoms || [];
    const entry = {
      stem: texMixed(q.s),
      options: opts,
      answer: texMixed(sol.a),
      solution: texDelimited(stripSyllabusPrefix(sol.sol, atomIds, atoms)),
    };
    for (const pk of q.p || []) {
      if (!byPaper[pk]) continue;
      if (byPaper[pk][q.i]) fail('题目 id 重复：#' + q.i + ' 卷 ' + pk);
      byPaper[pk][q.i] = entry;
      oldCount += 1;
    }
  }

  /* ---- 2009–2026 ---- */
  const aqByPaperNo = new Map();
  for (const x of allQuestions) {
    if (Number(x.year) < 2009) continue;
    for (const [p, no] of Object.entries(x.indexByPaper || {})) {
      aqByPaperNo.set(p + '|' + Number(x.year) + '|' + Number(no), x);
    }
  }
  for (const d of jjDocs) {
    const pk = String(d.vol);
    if (!byPaper[pk]) continue;
    const paperName = PAPERS.find((p) => p.pk === pk).name;
    for (const jq of d.qs || []) {
      const y = Number(jq.y);
      const no = Number(jq.no);
      const aq = aqByPaperNo.get(paperName + '|' + y + '|' + no);
      if (!aq) fail('缺少 2009–2026 题干：' + paperName + ' ' + y + ' 第 ' + no + ' 题');
      const opts = {};
      for (const [k, v] of Object.entries(aq.options || {})) opts[k] = texMixed(v);
      const key = pk + '|' + y + '|' + no;
      const ansRaw = rawAnswers.has(key) ? rawAnswers.get(key) : jq.ans;
      const entry = {
        stem: texMixed(aq.stem),
        options: opts,
        answer: safeAnswer(ansRaw, true),
        solution: texBare(jq.sol),
      };
      if (byPaper[pk][aq.id]) fail('题目 id 重复：#' + aq.id + ' 卷 ' + pk);
      byPaper[pk][aq.id] = entry;
      newCount += 1;
    }
  }

  /* ---- 输出 ---- */
  const papersOut = {};
  for (const p of PAPERS) {
    papersOut[p.name] = { byId: byPaper[p.pk] };
  }
  const combined = {
    meta: {
      title: '考研数学真题题库（1987–2026）· LaTeX 原文（网页预览 MathJax 用）',
      built: BUILT,
      format: '中文 + $...$ 行内 LaTeX；\\lim 已补 \\limits 置于正下方',
      counts: { old: oldCount, new: newCount },
      note: '由 build-qbank-tex.cjs 生成，题目 id 与 qbank-by-chapter 的题目 id 一致',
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
  console.log('· 1987–2008 卷次条目 ' + oldCount + '；2009–2026 卷次条目 ' + newCount);
}

main();

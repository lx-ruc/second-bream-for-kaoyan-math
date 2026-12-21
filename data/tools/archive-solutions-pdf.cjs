#!/usr/bin/env node
/**
 * 1987–2026 真题「答案 + 解析」PDF 预览生成器。
 *
 * 用 MathJax（LaTeX 解析器，项目自带 mathjax-full）把题干/选项/解析里的 LaTeX
 * 渲染成 SVG，再用无头 Chromium 打印成 A4 PDF（按卷别拆成 3 份）。
 *
 * 输入：
 *   data/external/anno-1987.json            1987–2008 题面/选项（1273 题）
 *   data/external/anno-1987-solutions.json  1987–2008 答案/大纲知识点/解析
 *   data/external/all_questions.json        2009–2026 题面/选项（912 独立题）
 *   考研数学第二大脑/v2/data/jj.json                  2009–2026 答案/解析/考点
 *   考研数学第二大脑/v2/data/exams.json               2009–2026 卷别/题号/题型/分值
 * 输出（默认）：
 *   data/preview/1987-2026-数学一.pdf / 数学二.pdf / 数学三.pdf
 *   data/preview/1987-2026-数学一.html （同内容 HTML，便于排查）
 *
 * 用法：node data/tools/archive-solutions-pdf.cjs [--paper 数学一] [--limit 10] [--out data/preview]
 *       可选：--only-new（只生成 2009–2026）、--no-pdf（只出 HTML）、--brain <目录>
 */
'use strict';

const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const { forceLimLimits, wrapBareMath, texBalanceIssue } = require('./lib/jj-text.cjs');

const ROOT = path.resolve(__dirname, '..', '..');
const DATA = path.join(ROOT, 'data', 'external');

function arg(flag, dflt) {
  const i = process.argv.indexOf(flag);
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : dflt;
}
const OUT_DIR = path.resolve(ROOT, arg('--out', 'data/preview'));
const ONLY_PAPER = arg('--paper', '');
const LIMIT = parseInt(arg('--limit', '0'), 10);
const ONLY_NEW = process.argv.includes('--only-new');
const ONLY_OLD = process.argv.includes('--only-old');
const NO_PDF = process.argv.includes('--no-pdf');
const BRAIN_DIR = path.resolve(arg('--brain', path.join(ROOT, '考研数学第二大脑')));
const PAPER_KEY = { '数学一': '1', '数学二': '2', '数学三': '3' };
const PAPER_NAME = { '1': '数学一', '2': '数学二', '3': '数学三' };

const CHROME = path.join(
  process.env.HOME,
  'Library/Caches/ms-playwright/chromium_headless_shell-1234/chrome-headless-shell-mac-arm64/chrome-headless-shell'
);

function fail(msg) {
  console.error('✗ ' + msg);
  process.exit(1);
}

/* ---------------- MathJax TeX → SVG ---------------- */
const { mathjax } = require('mathjax-full/js/mathjax.js');
const { TeX } = require('mathjax-full/js/input/tex.js');
const { SVG } = require('mathjax-full/js/output/svg.js');
const { liteAdaptor } = require('mathjax-full/js/adaptors/liteAdaptor.js');
const { RegisterHTMLHandler } = require('mathjax-full/js/handlers/html.js');
const { AllPackages } = require('mathjax-full/js/input/tex/AllPackages.js');

const adaptor = liteAdaptor();
RegisterHTMLHandler(adaptor);

let warnings = 0;
const warningMsgs = new Map();
function makeDoc(html) {
  const tex = new TeX({
    packages: AllPackages,
    inlineMath: [['$', '$'], ['\\(', '\\)']],
    displayMath: [['$$', '$$'], ['\\[', '\\]']],
    processEscapes: true,
    macros: {
      // MathJax 未内置闭合曲面积分 \oiint；定义成 mathop 以兼容 \oiint\limits_{S}
      oiint: '\\mathop{\\unicode{x222F}}',
    },
    formatError: (jax, err) => {
      warnings += 1;
      const key = String((err && err.message) || err).slice(0, 160);
      warningMsgs.set(key, (warningMsgs.get(key) || 0) + 1);
      return jax.formatError(err);
    },
  });
  const svg = new SVG({ fontCache: 'global' });
  const doc = mathjax.document(html, { InputJax: tex, OutputJax: svg });
  doc.render();
  return doc;
}

function esc(s) {
  return String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

// 把题干/选项里的 markdown 图片语法换成占位提示（原图文件不在本地）
function cleanWithFigures(s) {
  const marked = forceLimLimits(s)
    .replace(/\r\n/g, '\n')
    .replace(/!\[([^\]]*)\]\(([^)]+)\)/g, (m, alt) => '\u0000FIG:' + esc(alt || '示意图') + '\u0000');
  return esc(marked).replace(/\u0000FIG:([\s\S]*?)\u0000/g, (m, alt) => '<span class="fig">[图：' + alt + '（原图未随数据提供）]</span>');
}
const cleanStem = cleanWithFigures;

// 1987–2008：文本已带 $...$ 定界符
function cleanText(s) {
  return esc(forceLimLimits(s).replace(/\r\n/g, '\n'));
}

// 2009–2026：jj.json 答案/解析是「中文 + 裸 LaTeX」混排，先补 $...$ 再转义
function cleanBareText(s) {
  return esc(wrapBareMath(forceLimLimits(String(s || '').replace(/\r\n/g, '\n'))));
}

function renderQuestion(q, sol, atoms) {
  const paperKeys = Object.keys(q.n || {});
  const noList = paperKeys.map((k) => (PAPER_NAME[k] || k) + ' 第 ' + q.n[k] + ' 题').join(' / ');
  const atomTexts = (sol.atoms || []).map((id) => (atoms[id] ? atoms[id].text : id));
  const parts = [];
  parts.push('<section class="q">');
  parts.push(
    '<div class="head"><span class="year">' + q.y + '</span>' +
    '<span class="meta">' + esc(noList) + ' · ' + esc(q.t) + ' · <span class="qid">#' + q.i + '</span></span></div>'
  );
  parts.push('<div class="stem">' + cleanStem(q.s) + '</div>');
  if (q.o && Object.keys(q.o).length) {
    parts.push('<div class="opts">');
    Object.keys(q.o).forEach((k) => {
      parts.push('<div class="opt"><span class="ok">' + k + '.</span> ' + cleanWithFigures(q.o[k]) + '</div>');
    });
    parts.push('</div>');
  }
  if (atomTexts.length) {
    parts.push('<div class="atoms"><span class="tag">大纲知识点</span>' + atomTexts.map((t) => '<span class="atom">' + esc(t) + '</span>').join('') + '</div>');
  }
  parts.push('<div class="ans"><span class="tag">答案</span><span class="answer">' + esc(forceLimLimits(sol.a)) + '</span></div>');
  parts.push('<div class="sol"><span class="tag">解析</span><div class="solbody">' + cleanText(sol.sol) + '</div></div>');
  parts.push('</section>');
  return parts.join('\n');
}

const TRUNCATED_ANS_NOTE = '（答案原数据截断于 200 字，完整内容见解析）';

// 2009–2026 答案：jj.json 的 ans 有 20 条在 200 字处被截断，其中 8 条把 LaTeX
// 环境、\right 或花括号截断成 MathJax 无法解析的片段（MathJax 会整段原样吐出 $...$ 源码）。
// 处理：逐段检查 $...$ 公式，遇到第一个截断片段就丢掉其后内容并给出截断说明，前面的
// 合法公式照常渲染；没有截断问题的才整段渲染并加注。
const BROKEN_TAIL_RE = /[\^_\\]\s*$/;

function isBrokenTex(inner) {
  return !!texBalanceIssue(inner) || BROKEN_TAIL_RE.test(inner);
}

function renderNewAnswer(ans) {
  const raw = String(ans || '').replace(/\r\n/g, '\n');
  const wrapped = wrapBareMath(forceLimLimits(raw)) + (raw.length < 200 && /见$/.test(raw) ? '解析' : '');
  if (raw.length < 200) return esc(wrapped);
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
    out += esc(seg);
  }
  if (broken) {
    const prefix = out.replace(/[\s；;，,、]+$/, '');
    return (prefix ? prefix + ' ' : '') + '…<span class="fig">' + esc(TRUNCATED_ANS_NOTE) + '</span>';
  }
  return out + ' <span class="fig">…' + esc(TRUNCATED_ANS_NOTE) + '</span>';
}

function renderNewQuestion(r) {
  const q = r.aq;
  const opts = q.options || {};
  const parts = [];
  parts.push('<section class="q">');
  parts.push(
    '<div class="head"><span class="year">' + r.y + '</span>' +
    '<span class="meta">' + esc(r.paperName) + ' 第 ' + r.no + ' 题 · ' + esc(r.exam.t) +
    (r.exam.sc ? ' · ' + esc(r.exam.sc) + ' 分' : '') + '</span></div>'
  );
  parts.push('<div class="stem">' + cleanStem(q.stem) + '</div>');
  if (Object.keys(opts).length) {
    parts.push('<div class="opts">');
    Object.keys(opts).forEach((k) => {
      parts.push('<div class="opt"><span class="ok">' + k + '.</span> ' + cleanWithFigures(opts[k]) + '</div>');
    });
    parts.push('</div>');
  }
  if (r.kpName) {
    parts.push('<div class="atoms"><span class="tag">考点</span><span class="atom">' + esc(r.kpName) + '</span></div>');
  }
  parts.push('<div class="ans"><span class="tag">答案</span><span class="answer">' + renderNewAnswer(r.jq.ans) + '</span></div>');
  parts.push('<div class="sol"><span class="tag">解析</span><div class="solbody">' + cleanBareText(r.jq.sol) + '</div></div>');
  parts.push('</section>');
  return parts.join('\n');
}

function buildHtml(paperName, rows, atoms, onlyOld) {
  const oldCount = rows.filter((r) => r.kind === 'old').length;
  const newCount = rows.length - oldCount;
  const body = rows.map((r) => (r.kind === 'old' ? renderQuestion(r.q, r.sol, atoms) : renderNewQuestion(r))).join('\n');
  const title = onlyOld
    ? `1987–2008 考研数学（${paperName}）真题答案与解析`
    : `1987–2026 考研数学（${paperName}）真题答案与解析`;
  const cover = onlyOld
    ? `<div class="cover">
  <h1>1987–2008 考研数学（${paperName}）<br>真题答案与解析</h1>
  <div class="sub">共 ${rows.length} 题 · 按年份排序 · 官方大纲原子知识点标注</div>
  <div class="sum">解析由 LLM 按官方大纲知识点生成，并经结构化校验；<br>图形题未附原图，按题干条件与常见图形依据作答，解析中已注明。</div>
  <div class="note">说明：<br>
  1. 题标注官方大纲原子知识点。<br>
  2. 「答案」为最终结果或选项字母；证明题为结论式答案或「证明见解析」。<br>
  3. 带图题的原图未随数据提供，题干中标注「[图：…]」。<br>
  4. 公式已在生成时用 MathJax 转成内嵌 SVG，浏览器直接打开即可看见排版后的公式。</div>
</div>`
    : `<div class="cover">
  <h1>1987–2026 考研数学（${paperName}）<br>真题答案与解析</h1>
  <div class="sub">共 ${rows.length} 题（1987–2008：${oldCount} 题；2009–2026：${newCount} 题）<br>按年份排序</div>
  <div class="sum">1987–2008 解析由 LLM 按官方大纲知识点生成，并经结构化校验；<br>2009–2026 题干/选项取自题库 all_questions，答案/解析取自题库 jj 数据。<br>图形题未附原图，按题干条件与常见图形依据作答，解析中已注明。</div>
  <div class="note">说明：<br>
  1. 1987–2008 题标注官方大纲原子知识点；2009–2026 题标注题库考点名称。<br>
  2. 「答案」为最终结果或选项字母；证明题为结论式答案或「证明见解析」。<br>
  3. 带图题的原图未随数据提供，题干中标注「[图：…]」。<br>
  4. 公式已在生成时用 MathJax 转成内嵌 SVG，极限下标统一置于 lim 正下方。</div>
</div>`;
  return `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8">
<title>${title}</title>
<style>
  @page { size: A4; margin: 15mm 14mm 16mm 14mm; }
  * { box-sizing: border-box; }
  body { font-family: "Songti SC", "PingFang SC", "Noto Serif CJK SC", serif; font-size: 10.5pt; line-height: 1.62; color: #111; margin: 0; }
  .cover { text-align: center; padding: 30mm 0 10mm; page-break-after: always; }
  .cover h1 { font-size: 22pt; margin: 0 0 6mm; letter-spacing: 1px; }
  .cover .sub { font-size: 12pt; color: #444; margin-bottom: 12mm; }
  .cover .sum { font-size: 10.5pt; color: #333; line-height: 2; }
  .cover .note { margin-top: 14mm; font-size: 9pt; color: #666; text-align: left; display: inline-block; max-width: 150mm; line-height: 1.8; border-top: 1px solid #bbb; padding-top: 4mm; }
  .q { border-top: 1.2px solid #333; padding: 8px 0 10px; page-break-inside: avoid; }
  .q .head { display: flex; align-items: baseline; gap: 6px; margin-bottom: 3px; }
  .year { font-weight: bold; font-size: 12pt; color: #0b3d91; }
  .meta { font-size: 9.5pt; color: #555; }
  .qid { color: #999; font-family: monospace; }
  .stem { margin: 2px 0 4px; white-space: pre-wrap; }
  .opts { margin: 2px 0 4px 10px; }
  .opt { margin: 1px 0; }
  .ok { font-weight: bold; }
  .fig { color: #a33; font-size: 9pt; }
  .atoms { margin: 3px 0 2px; font-size: 9.5pt; }
  .atom { display: inline-block; background: #eef3fb; border: 1px solid #c9d8ef; border-radius: 3px; padding: 0 5px; margin: 0 4px 2px 0; }
  .tag { display: inline-block; font-size: 8.5pt; font-weight: bold; color: #fff; background: #555; border-radius: 2px; padding: 0 4px; margin-right: 5px; vertical-align: 1px; }
  .ans { margin: 4px 0 2px; }
  .ans .tag { background: #b3261e; }
  .answer { font-weight: bold; }
  .sol { margin: 2px 0 0; }
  .sol .tag { background: #2f6f3e; }
  .solbody { margin-top: 2px; white-space: pre-wrap; text-align: justify; }
  mjx-container { margin: 0 !important; }
  mjx-container[display="true"] { margin: 3px 0 !important; overflow-x: auto; overflow-y: hidden; }
</style></head><body>
${cover}
${body}
</body></html>`;
}

/* ---------------- 数据装载 ---------------- */
function loadOldRows(anno, qs) {
  const annoQs = Array.isArray(anno.qs) ? anno.qs : [];
  return annoQs.map((q) => ({ kind: 'old', q, sol: qs[String(q.i)] })).filter((r) => r.sol);
}

function loadNewRows(pk) {
  const paperName = PAPER_NAME[pk];
  const allQ = JSON.parse(fs.readFileSync(path.join(DATA, 'all_questions.json'), 'utf8'))
    .filter((x) => Number(x.year) >= 2009);
  const jjDocs = JSON.parse(fs.readFileSync(path.join(BRAIN_DIR, 'v2', 'data', 'jj.json'), 'utf8')).docs;
  const exams = JSON.parse(fs.readFileSync(path.join(BRAIN_DIR, 'v2', 'data', 'exams.json'), 'utf8')).exams;

  const aqByPaperNo = new Map();
  for (const x of allQ) {
    for (const [p, no] of Object.entries(x.indexByPaper || {})) {
      aqByPaperNo.set(p + '|' + Number(x.year) + '|' + Number(no), x);
    }
  }
  const examByKey = new Map(
    exams.map((e) => [String(e.vol) + '|' + Number(e.y) + '|' + Number(e.no), e])
  );

  const rows = [];
  for (const d of jjDocs) {
    if (String(d.vol) !== pk) continue;
    for (const jq of d.qs || []) {
      const y = Number(jq.y);
      const no = Number(jq.no);
      const exam = examByKey.get(pk + '|' + y + '|' + no);
      const aq = aqByPaperNo.get(paperName + '|' + y + '|' + no);
      if (!exam) fail(`找不到 2009–2026 考试信息：${paperName} ${y} 第 ${no} 题`);
      if (!aq) fail(`找不到 2009–2026 题干：${paperName} ${y} 第 ${no} 题`);
      rows.push({ kind: 'new', y, no, aq, jq, exam, kpName: d.kp_name || '', paperName });
    }
  }
  rows.sort((a, b) => a.y - b.y || a.no - b.no);
  return rows;
}

/* ---------------- 校对：转好的 HTML 里不能再残留 $...$ 或 \命令 ---------------- */
function findLatexLeaks(typesetHtml) {
  // 公式已转成 <mjx-container><svg>…；去掉这些容器后，文本节点不应再有 LaTeX 定界符或命令
  const textOnly = typesetHtml.replace(/<mjx-container[\s\S]*?<\/mjx-container>/g, '');
  const leaks = [];
  const re = /\$[^$<>]{1,200}\$|\\[a-zA-Z]{2,}/g;
  let m;
  while ((m = re.exec(textOnly)) && leaks.length < 8) leaks.push(m[0].slice(0, 90));
  return leaks;
}

/* ---------------- main ---------------- */
function main() {
  const anno = JSON.parse(fs.readFileSync(path.join(DATA, 'anno-1987.json'), 'utf8'));
  const solFile = JSON.parse(fs.readFileSync(path.join(DATA, 'anno-1987-solutions.json'), 'utf8'));
  const atoms = solFile.atoms;
  const qs = solFile.qs;

  if (!NO_PDF && !fs.existsSync(CHROME)) fail('找不到无头 Chromium：' + CHROME);

  fs.mkdirSync(OUT_DIR, { recursive: true });
  const papers = ONLY_PAPER ? [ONLY_PAPER] : ['数学一', '数学二', '数学三'];

  for (const paper of papers) {
    const pk = PAPER_KEY[paper];
    if (!pk) fail('未知卷别：' + paper);

    const oldRows = loadOldRows(anno, qs).filter((r) => (r.q.p || []).includes(pk));
    oldRows.sort((a, b) => a.q.y - b.q.y || (a.q.n[pk] || 0) - (b.q.n[pk] || 0) || a.q.i - b.q.i);
    const newRows = loadNewRows(pk);
    let rows = ONLY_OLD ? oldRows : ONLY_NEW ? newRows : [...oldRows, ...newRows];
    if (LIMIT > 0) rows = rows.slice(0, LIMIT);

    const html = buildHtml(paper, rows, atoms, ONLY_OLD);
    const base = (ONLY_OLD ? '1987-2008-' : '1987-2026-') + paper;
    const htmlPath = path.join(OUT_DIR, base + '.html');
    console.log('· ' + paper + '：' + rows.length + ' 题 → HTML ' + Math.round(html.length / 1024) + ' KB');
    if (NO_PDF) {
      fs.writeFileSync(htmlPath, html, 'utf8');
      continue;
    }

    const doc = makeDoc(html);
    const typeset =
      '<!doctype html><html lang="zh-CN">' +
      adaptor.outerHTML(doc.document.head) +
      adaptor.outerHTML(doc.document.body) +
      '</html>';
    const leaks = findLatexLeaks(typeset);
    if (leaks.length) fail(paper + ' 仍有 LaTeX 源码残留：' + JSON.stringify(leaks));
    // 浏览器直接打开 HTML 就能看到排版好的公式：输出 MathJax 转好的内嵌 SVG 版本
    fs.writeFileSync(htmlPath, typeset, 'utf8');
    const pdfPath = path.join(OUT_DIR, base + '.pdf');
    try {
      execFileSync(CHROME, [
        '--headless',
        '--disable-gpu',
        '--no-pdf-header-footer',
        '--print-to-pdf=' + pdfPath,
        '--virtual-time-budget=30000',
        'file://' + htmlPath,
      ], { stdio: 'pipe', timeout: 300000 });
    } catch (e) {
      fail('Chromium 打印 PDF 失败：' + (e.stderr ? String(e.stderr).slice(0, 500) : e.message));
    }
    if (!fs.existsSync(pdfPath)) fail('PDF 未生成：' + pdfPath);
    const mb = (fs.statSync(pdfPath).size / 1024 / 1024).toFixed(1);
    console.log('✓ ' + htmlPath + '  ' + Math.round(typeset.length / 1024 / 1024) + ' MB');
    console.log('✓ ' + pdfPath + '  ' + mb + ' MB');
  }
  if (warnings) {
    console.log('MathJax 警告次数：' + warnings);
    for (const [msg, n] of [...warningMsgs.entries()].slice(0, 10)) console.log('  ' + n + '× ' + msg);
  }
}

main();

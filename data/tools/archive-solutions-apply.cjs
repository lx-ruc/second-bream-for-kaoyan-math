#!/usr/bin/env node
/**
 * 汇总并校验 1987-2008 答案与解析 → data/external/anno-1987-solutions.json
 *
 * 用法：node data/tools/archive-solutions-apply.cjs [--check]
 *   --check  只校验，不写文件
 *
 * 校验项：1273 题全覆盖且不重复；atoms 必为该题可选大纲原子考点（1-3 个）；
 *         a 非空且符合题型（选择题 A-D、判断题 正确/错误、证明题 证明见解析）；
 *         sol 非空且含【大纲知识点】。
 */
'use strict';

const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..', '..');
const DATA = path.join(ROOT, 'data/external');
const WORK = path.join(DATA, 'sol-work');
const OUT_DIR = path.join(WORK, 'out');
const FINAL = path.join(DATA, 'anno-1987-solutions.json');
const CHECK_ONLY = process.argv.includes('--check');

// LLM 生成的「答案」里，不少纯 LaTeX 公式没有包 $…$，导致 PDF 里直接显示源码。
// 这里统一补上定界符；含中文的 13 条逐条给出规范化写法（公式段包 $，文字保留正文）。
const MIXED_ANSWER_FIX = {
  '1072': "$\\varphi'(x)=\\begin{cases}\\dfrac{x f(x)-\\int_0^x f(t)\\,\\mathrm{d}t}{x^2},&x\\ne0,\\\\ \\dfrac{A}{2},&x=0,\\end{cases}\\quad \\varphi'(x)\\text{在 }x=0\\text{ 处连续}$",
  '1075': '$a=-3,\\ b=0,\\ \\lambda=-1$；$\\boldsymbol A$ 不能相似于对角矩阵',
  '1076': '(1) 证明见解析；(2) $\\boldsymbol A\\boldsymbol B^{-1}=\\boldsymbol P$',
  '1281': '$x=-\\frac{1}{\\ln 2}$，极小值为 $-\\frac{1}{e\\ln 2}$',
  '1431': '$\\alpha=-3,\\ \\beta=2,\\ \\gamma=-1$；通解为 $y=C_1e^x+C_2e^{2x}+xe^x$',
  '1492': '$g(x)=\\begin{cases}-\\sqrt{\\frac{1-x}{2}},&x<-1,\\\\ \\sqrt[3]{x},&-1\\le x\\le 8,\\\\ \\frac{x+16}{12},&x>8;\\end{cases}$ 无间断点；不可导点为 $x=-1,\\ 0$',
  '1509': '$\\lambda=-\\frac45\\text{ 时无解；}\\lambda=1\\text{ 时有无穷多解，通解为 }(1,-1,0)^T+t(0,1,1)^T\\ (t\\in\\mathbb R)\\text{；}\\lambda\\ne1,-\\frac45\\text{ 时有唯一解}$',
  '1531': '(1) $a=-1$ 且 $b\\ne3$ 时不能表示；(2) $a\\ne-1$ 或 $a=-1,b=3$ 时可表示',
  '1573': '$f(x)=e^{x/\\sin x}$；$x=0$ 为可去间断点；$x=k\\pi\\,(k=\\pm1,\\pm2,\\cdots)$ 为第二类间断点',
  '1695': '$f(y)=\\begin{cases}\\dfrac{1}{2y},& e^2<y<e^4,\\\\0,&\\text{其他}.\\end{cases}$',
  '1959': '(1) $f(\\boldsymbol{x})=\\boldsymbol{x}^{\\mathrm T}\\boldsymbol{A}^{-1}\\boldsymbol{x}$；(2) 规范形相同',
  '1961': '$p(u)=\\begin{cases}1-\\dfrac{u}{2},&0\\leqslant u\\leqslant 2,\\\\0,&\\text{其他}\\end{cases}$',
  '1997': '$f(x)=1-\\frac12\\ln(1+x^2)$，极大值 $1$（无极小值）',
};

function normalizeAnswer(i, a) {
  const s = String(a).trim();
  if (MIXED_ANSWER_FIX[i]) return MIXED_ANSWER_FIX[i];
  if (/\$|\\\(/.test(s)) return s;
  if (/\\[a-zA-Z]{2,}/.test(s)) return '$' + s + '$';
  return s;
}

// 校验答案里不再有「数学定界符之外」的 LaTeX 命令
function hasBareLatex(s) {
  const masked = String(s).replace(/\$\$[\s\S]*?\$\$|\\\[[\s\S]*?\\\]|\\\([\s\S]*?\\\)|(?<!\\)\$[\s\S]*?(?<!\\)\$/g, '');
  return /\\[a-zA-Z]{2,}/.test(masked);
}

const input = JSON.parse(fs.readFileSync(path.join(WORK, 'input.json'), 'utf8'));
const atoms = JSON.parse(fs.readFileSync(path.join(WORK, 'atoms.json'), 'utf8'));
const items = input.items;
const byId = new Map(items.map((x) => [x.i, x]));

const files = fs.readdirSync(OUT_DIR).filter((f) => /^batch-\d+\.json$/.test(f)).sort();
const errors = [];
const qs = {};
let model = '';
let rows = 0;

for (const f of files) {
  let d;
  try {
    d = JSON.parse(fs.readFileSync(path.join(OUT_DIR, f), 'utf8'));
  } catch (e) {
    errors.push(f + ' 不是合法 JSON: ' + e.message);
    continue;
  }
  if (d.model) model = d.model;
  if (!Array.isArray(d.items)) {
    errors.push(f + ' 缺 items');
    continue;
  }
  d.items.forEach((x) => {
    rows += 1;
    const it = byId.get(x.i);
    const where = f + ' → 题 ' + x.i;
    if (!it) return errors.push(where + '：题号不在 1273 题内');
    if (qs[x.i]) return errors.push(where + '：重复');
    if (!x.a || !String(x.a).trim()) return errors.push(where + '：缺答案 a');
    const ans = normalizeAnswer(x.i, x.a);
    if (hasBareLatex(ans)) return errors.push(where + '：答案含未包定界符的 LaTeX：' + ans);
    if (!x.sol || String(x.sol).trim().length < 30) return errors.push(where + '：解析过短');
    if (!String(x.sol).includes('【大纲知识点】')) return errors.push(where + '：解析缺【大纲知识点】');
    if (!Array.isArray(x.atoms) || !x.atoms.length) return errors.push(where + '：缺 atoms');
    if (x.atoms.length > 3) return errors.push(where + '：atoms 超过 3 个');
    for (const a of x.atoms) {
      if (!atoms[a]) return errors.push(where + '：atoms 含不存在的大纲考点 ' + a);
      if (!it.allowed.includes(a)) return errors.push(where + '：atoms ' + a + ' 不在该题可选范围（' + it.allowed.join(',') + '）');
    }
    if (it.t === '选择题') {
      if (!/^[A-D]$/.test(ans)) return errors.push(where + '：选择题答案不是单个 A-D：' + ans);
    } else if (it.t === '判断题') {
      if (!['正确', '错误'].includes(ans)) return errors.push(where + '：判断题答案不是正确/错误：' + ans);
    } else if (it.t === '证明题') {
      if (ans !== '证明见解析') return errors.push(where + '：证明题 a 应为 证明见解析：' + ans);
    }
    qs[x.i] = { a: ans, atoms: x.atoms, sol: x.sol };
  });
}

const missing = items.filter((it) => !qs[it.i]);
if (missing.length) {
  errors.push('缺 ' + missing.length + ' 题：' + missing.slice(0, 20).map((x) => x.i).join(','));
}

if (errors.length) {
  console.error('✗ 校验失败 ' + errors.length + ' 条');
  errors.slice(0, 40).forEach((e) => console.error('  ' + e));
  if (errors.length > 40) console.error('  …还有 ' + (errors.length - 40) + ' 条');
  process.exit(1);
}

const byType = {};
const atomUse = {};
items.forEach((it) => {
  byType[it.t] = (byType[it.t] || 0) + 1;
  qs[it.i].atoms.forEach((a) => { atomUse[a] = (atomUse[a] || 0) + 1; });
});

console.log('✓ 校验通过：' + items.length + ' 题（行 ' + rows + '），atoms 全部属于该题可选官方大纲原子考点');
console.log('  题型: ' + Object.keys(byType).map((k) => k + ' ' + byType[k]).join(' / '));
console.log('  用到的大纲原子考点: ' + Object.keys(atomUse).length + ' / ' + Object.keys(atoms).length);

if (CHECK_ONLY) process.exit(0);

const out = {
  meta: {
    from: 1987,
    to: 2008,
    total: items.length,
    built: new Date().toISOString().slice(0, 10),
    model,
    generator: 'kaoyan-Math-2.0/scripts/archive-solutions-gen.cjs',
    validator: 'kaoyan-Math-2.0/scripts/archive-solutions-apply.cjs',
    questionSource: 'question-bank-package/data/anno-1987.json',
    syllabusSource: '考研数学第二大脑/mp/data/syllabus.js（官方考研数学大纲 2027 版，241 个原子考点）',
    note: '答案与解析由 LLM 按官方大纲原子考点生成并逐题校验 atoms/a/结构；选择题答案仅为选项字母，判断题答案仅 正确/错误，证明题答案为 证明见解析。图形题未提供图片，解析依据题干与真题常见图形。',
  },
  atoms,
  qs,
};
fs.writeFileSync(FINAL, JSON.stringify(out), 'utf8');
const kb = (fs.statSync(FINAL).size / 1024).toFixed(0);
console.log('✓ 写出 ' + path.relative(path.resolve(ROOT, '..'), FINAL) + '  ' + kb + ' KB');

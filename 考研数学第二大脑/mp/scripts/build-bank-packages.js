#!/usr/bin/env node
/**
 * 构建按试卷拆分的三个题库分包：packageBank1 / packageBank2 / packageBank3
 *
 * 为什么按卷拆：每卷题库 JSON 约 0.95MB，合并成一个分包（数据 + 页面）会超过微信
 * 单个分包 2MB 的上限；拆成三卷后每包约 1MB。三卷页面代码完全一致，所以模板放在
 * scripts/bank-template/，由本脚本连同卷数据一起复制生成，不手抄三份。
 *
 * 数据源：../../data/external/qbank-by-chapter/{数学一,数学二,数学三}.json
 *         由 ../../data/tools/build-qbank-from-jsonlib.cjs 从新 JSON 真题库生成
 * 用法：node scripts/build-bank-packages.js [--src <目录>]
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const DEFAULT_SRC = path.resolve(ROOT, '../../data/external/qbank-by-chapter');
const TEMPLATE = path.join(__dirname, 'bank-template');
const PACKAGES = [
  { file: '数学一.json', paper: '数学一', root: 'packageBank1', vol: '1' },
  { file: '数学二.json', paper: '数学二', root: 'packageBank2', vol: '2' },
  { file: '数学三.json', paper: '数学三', root: 'packageBank3', vol: '3' },
];
const PAGES = ['home', 'browse', 'list', 'question', 'search'];
const MAX_PACKAGE_BYTES = 2 * 1024 * 1024;

function argValue(flag) {
  const argv = process.argv.slice(2);
  const eq = argv.find((a) => a.startsWith(flag + '='));
  if (eq) return eq.slice(flag.length + 1);
  const idx = argv.indexOf(flag);
  return idx !== -1 && argv[idx + 1] ? argv[idx + 1] : '';
}

function fail(msg) {
  console.error('✗ ' + msg);
  process.exit(1);
}

function ensureAppJson() {
  const file = path.join(ROOT, 'app.json');
  if (!fs.existsSync(file)) fail('缺少 app.json');
  const app = JSON.parse(fs.readFileSync(file, 'utf8'));
  const subs = app.subPackages || [];
  const want = PAGES.map((p) => 'pages/' + p + '/' + p);
  for (const pkg of PACKAGES) {
    const sub = subs.find((s) => s.root === pkg.root);
    if (!sub) fail('app.json subPackages 缺少 ' + pkg.root);
    const got = (sub.pages || []).slice().sort().join(',');
    if (got !== want.slice().sort().join(',')) {
      fail('app.json ' + pkg.root + ' 的 pages 应为: ' + want.join(', '));
    }
  }
}

/** 结构校验：坏数据宁可构建失败，也不要打包进小程序白屏。 */
function validateBank(bank, pkg, seenIds) {
  if (!bank || typeof bank !== 'object') fail(pkg.file + ' 不是对象');
  if (bank.paper !== pkg.paper) fail(pkg.file + ' paper 字段为 ' + bank.paper + '，期望 ' + pkg.paper);
  if (!Array.isArray(bank.chapters) || !bank.chapters.length) fail(pkg.file + ' 没有 chapters');
  let total = 0;
  for (const ch of bank.chapters) {
    if (!ch.chapterId || !ch.chapter || !Array.isArray(ch.kps)) fail(pkg.file + ' 章节结构不完整: ' + ch.chapter);
    for (const kp of ch.kps) {
      if (!kp.kpId || !kp.kp || !Array.isArray(kp.years)) fail(pkg.file + ' 考点结构不完整: ' + kp.kp);
      for (const yr of kp.years) {
        if (!Array.isArray(yr.questions)) fail(pkg.file + ' 年份下没有 questions: ' + yr.year);
        for (const q of yr.questions) {
          total++;
          if (!Number.isFinite(q.id) || !q.id) fail(pkg.file + ' 题目缺少 id');
          if (seenIds.has(q.id)) fail(pkg.file + ' 题目 id 重复: ' + q.id);
          seenIds.add(q.id);
          if (!q.stem || !q.answer || !q.solution) fail(pkg.file + ' 题目 ' + q.id + ' 缺题干/答案/解析');
          if (q.type === '选择题') {
            const ks = q.options ? Object.keys(q.options) : [];
            if (ks.length !== 4) fail(pkg.file + ' 选择题 ' + q.id + ' 选项不是 4 个');
          }
        }
      }
    }
  }
  const declared = bank.meta && Number(bank.meta.questionSeats);
  if (declared && declared !== total) {
    fail(pkg.file + ' 实际题量 ' + total + ' 与 meta.questionSeats(' + declared + ') 不一致');
  }
  return total;
}

function copyDir(src, dst) {
  fs.mkdirSync(dst, { recursive: true });
  for (const name of fs.readdirSync(src)) {
    const s = path.join(src, name);
    const d = path.join(dst, name);
    if (fs.statSync(s).isDirectory()) copyDir(s, d);
    else fs.copyFileSync(s, d);
  }
}

function dirSize(dir) {
  let sum = 0;
  for (const name of fs.readdirSync(dir)) {
    const p = path.join(dir, name);
    const st = fs.statSync(p);
    sum += st.isDirectory() ? dirSize(p) : st.size;
  }
  return sum;
}

function build() {
  const srcDir = path.resolve(argValue('--src') || DEFAULT_SRC);
  if (!fs.existsSync(srcDir)) fail('题库数据源目录不存在: ' + srcDir);
  ensureAppJson();

  const seenIds = new Set();
  const summary = [];
  for (const pkg of PACKAGES) {
    const srcFile = path.join(srcDir, pkg.file);
    if (!fs.existsSync(srcFile)) fail('缺少数据文件: ' + srcFile);
    const bank = JSON.parse(fs.readFileSync(srcFile, 'utf8'));
    seenIds.clear();
    const total = validateBank(bank, pkg, seenIds);

    const outDir = path.join(ROOT, pkg.root);
    fs.rmSync(outDir, { recursive: true, force: true });
    fs.mkdirSync(path.join(outDir, 'data'), { recursive: true });

    for (const page of PAGES) {
      copyDir(path.join(TEMPLATE, 'pages', page), path.join(outDir, 'pages', page));
    }
    fs.writeFileSync(path.join(outDir, 'vol.js'), "'use strict';\nmodule.exports = '" + pkg.vol + "';\n");
    fs.writeFileSync(
      path.join(outDir, 'data', 'qbank.js'),
      "'use strict';\n// 由 scripts/build-bank-packages.js 从 " + pkg.file + " 生成，勿手改\nmodule.exports = " + JSON.stringify(bank) + ';\n'
    );

    const size = dirSize(outDir);
    if (size >= MAX_PACKAGE_BYTES) {
      fail(pkg.root + ' 体积 ' + (size / 1024 / 1024).toFixed(2) + 'MB，超过微信单个分包 2MB 上限');
    }
    summary.push({
      root: pkg.root,
      paper: pkg.paper,
      chapters: bank.chapters.length,
      questions: total,
      kb: Math.round(size / 1024),
    });
  }

  console.log('✓ 已生成三卷题库分包：');
  for (const s of summary) {
    console.log('  ' + s.root + '  ' + s.paper + '  ' + s.chapters + ' 章  ' + s.questions + ' 题  ' + s.kb + 'KB');
  }
}

build();

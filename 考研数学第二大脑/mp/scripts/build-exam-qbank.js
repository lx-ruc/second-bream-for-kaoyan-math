#!/usr/bin/env node
/**
 * 生成 packageExam/data/qbank.js：2009–2026 真题详情（键 "卷|年|题号" → {s,a,sol,kp}）。
 *
 * 数据源 ../../data/external/exam-qbank.json 由 data/tools/build-qbank-from-jsonlib.cjs
 * 从新 JSON 真题库生成（与 packageBank1/2/3 同一份主数据）；kp 沿用旧 92 考点坐标映射
 * （data/external/exam-kp.json），供详情页展示考点标准思路与精讲链接。
 *
 * 用法：node scripts/build-exam-qbank.js
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const SRC = path.resolve(ROOT, '../../data/external/exam-qbank.json');
const OUT_DIR = path.join(ROOT, 'packageExam', 'data');
const OUT = path.join(OUT_DIR, 'qbank.js');
const MAX_PACKAGE_BYTES = 2 * 1024 * 1024;

function fail(msg) {
  console.error('✗ ' + msg);
  process.exit(1);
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

function main() {
  if (!fs.existsSync(SRC)) fail('缺少 ' + SRC + '，先跑 node data/tools/build-qbank-from-jsonlib.cjs');
  const data = JSON.parse(fs.readFileSync(SRC, 'utf8'));
  const keys = Object.keys(data);
  if (!keys.length) fail('exam-qbank.json 为空');
  for (const k of keys) {
    if (!/^[123]\|\d{4}\|\d+$/.test(k)) fail('键格式异常: ' + k);
    const q = data[k];
    if (!q || !q.s || !q.a || !q.sol || !q.kp) fail('条目字段不完整: ' + k);
  }
  fs.mkdirSync(OUT_DIR, { recursive: true });
  fs.writeFileSync(
    OUT,
    "'use strict';\n// 由 scripts/build-exam-qbank.js 从 data/external/exam-qbank.json 生成，勿手改\nmodule.exports = " + JSON.stringify(data) + ';\n'
  );
  const size = dirSize(path.join(ROOT, 'packageExam'));
  if (size >= MAX_PACKAGE_BYTES) {
    fail('packageExam 体积 ' + (size / 1024 / 1024).toFixed(2) + 'MB，超过微信单个分包 2MB 上限');
  }
  console.log('✓ packageExam/data/qbank.js  ' + keys.length + ' 条  ' + Math.round(size / 1024) + 'KB（分包）');
}

main();

#!/usr/bin/env node
/**
 * 把小程序「黎曼考研刷题」的题库与算法 + riemann-web/src 的前端，打包成单文件网页：
 *   riemann-web/dist/黎曼考研刷题.html（登录墙后的 /brush/app 直接吐这个文件）。
 *
 * 数据与算法直接取自 ../riemann-kaoyan-math/utils（与小程序同一份，不复制不改写）：
 *   exam-bank.js / questions.js / similarity.js / score.js / image-proc.js
 * 跑法：node build.mjs（或 npm run build，在 riemann-web/ 下）
 */
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs'
import path from 'node:path'
import vm from 'node:vm'
import { fileURLToPath } from 'node:url'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const MP_UTILS = path.resolve(HERE, '..', 'riemann-kaoyan-math', 'utils')
const SRC = path.join(HERE, 'src')
const DIST = path.join(HERE, 'dist')
const OUT_NAME = '黎曼考研刷题.html'

const MODULES = [
  ['utils/exam-bank', 'exam-bank.js'],
  ['utils/questions', 'questions.js'],
  ['utils/similarity', 'similarity.js'],
  ['utils/score', 'score.js'],
  ['utils/image-proc', 'image-proc.js'],
]

const APP_FILES = [
  'lib.js',
  'math-render.js',
  'store-web.js',
  'views-shared.js',
  'views-home.js',
  'views-practice.js',
  'views-result.js',
  'views-wrong.js',
  'views-favorite.js',
  'views-profile.js',
  'views-scan.js',
  'app.js',
]

function read(file) {
  return readFileSync(file, 'utf-8')
}

function guardScript(code) {
  return code.replace(/<\/script/gi, '<\\/script')
}

for (const [, file] of MODULES) {
  const p = path.join(MP_UTILS, file)
  if (!existsSync(p)) {
    console.error('缺少小程序源文件：' + p)
    process.exit(1)
  }
}
for (const file of APP_FILES) {
  const p = path.join(SRC, file)
  if (!existsSync(p)) {
    console.error('缺少前端源文件：' + p)
    process.exit(1)
  }
}

const parts = []
parts.push('/* 黎曼考研刷题 · 网页版 —— 由 riemann-web/build.mjs 自动生成，请改 riemann-web/src 或 riemann-kaoyan-math/utils 后重新构建 */')
parts.push(`(function () {
'use strict';
const __registry = {};
const __cache = {};
function __define(name, fn) { __registry[name] = fn; }
function __resolve(from, req) {
  if (!req.startsWith('.')) return req.replace(/\\.js$/, '');
  const base = from.split('/').slice(0, -1).join('/');
  return ((base ? base + '/' : '') + req.replace(/^\\.\\//, '')).replace(/\\.js$/, '');
}
function __require(name) {
  const key = name.replace(/\\.js$/, '');
  if (__cache[key]) return __cache[key].exports;
  const fn = __registry[key];
  if (!fn) throw new Error('module not found: ' + key);
  const module = { exports: {} };
  __cache[key] = module;
  fn(module, module.exports, function (req) { return __require(__resolve(key, req)); });
  return module.exports;
}`)

for (const [name, file] of MODULES) {
  const code = guardScript(read(path.join(MP_UTILS, file)))
  parts.push(`/* ---- ${name} ← riemann-kaoyan-math/utils/${file} ---- */\n__define(${JSON.stringify(name)}, function (module, exports, require) {\n${code}\n});`)
}
for (const file of APP_FILES) {
  const code = guardScript(read(path.join(SRC, file)))
  parts.push(`/* ---- src/${file} ---- */\n${code}`)
}
parts.push('})();')

const js = parts.join('\n')
const css = read(path.join(SRC, 'brush.css')).replace(/<\/style/gi, '<\\/style')
const tpl = read(path.join(SRC, 'index.template.html'))
if (!tpl.includes('/*__CSS__*/') || !tpl.includes('/*__JS__*/')) {
  console.error('模板缺少 /*__CSS__*/ 或 /*__JS__*/ 占位符')
  process.exit(1)
}
const html = tpl.replace('/*__CSS__*/', () => css).replace('/*__JS__*/', () => js)

// 语法自检：打包后的脚本必须在 Node 里能解析（不执行）
try {
  new vm.Script(js, { filename: 'brush-bundle.js' })
} catch (e) {
  console.error('打包后的脚本有语法错误：' + e.message)
  process.exit(1)
}
if (/<\/script/i.test(js)) {
  console.error('打包后的脚本里出现了未转义的 </script>')
  process.exit(1)
}

mkdirSync(DIST, { recursive: true })
const out = path.join(DIST, OUT_NAME)
writeFileSync(out, html, 'utf-8')
const kb = (Buffer.byteLength(html, 'utf-8') / 1024).toFixed(1)
console.log(`写出 ${path.relative(path.resolve(HERE, '..'), out)}  ${kb} KB`)
console.log(`小程序模块 ${MODULES.length} 个 + 前端文件 ${APP_FILES.length} 个`)

#!/usr/bin/env node
/**
 * 把「真题档案室」（考研数学第二大脑/v2/dist/真题档案室.html）打包成
 * 刷题网页版可发货的登录版单文件：riemann-web/dist/黎曼考研刷题-档案室.html
 *
 * 只做「部署适配」变换，不改题库数据与业务逻辑：
 *   1) Google Fonts 改为非阻塞加载（国内网络访问不了时不拖慢首屏，系统字体兜底）
 *   2) 注入账号脚本：按登录用户名把 localStorage 的 ekb.* 键隔离开（rb:<用户名>:ekb.*），
 *      并在顶栏追加「用户名 · 退出登录」（用户名取自服务端写入的 buser Cookie，仅做展示与命名空间，
 *      鉴权仍是 HttpOnly 的 bsess）
 *   3) 隐藏依赖 /api/ocr 的「拍照/上传图片搜题」入口（线上未接 OCR 服务），文案同步去掉图片搜题
 *   4) 标题改为「黎曼刷题 · 真题档案室」
 *
 * 跑法：node riemann-web/build-archive.mjs（在仓库根或 riemann-web/ 下都行）
 * 可选参数：--src <html>  --out <html>
 */
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const DEFAULT_SRC = path.resolve(HERE, '..', '考研数学第二大脑', 'v2', 'dist', '真题档案室.html')
const DEFAULT_OUT = path.resolve(HERE, 'dist', '黎曼考研刷题-档案室.html')

function argValue(name) {
  const i = process.argv.indexOf(name)
  return i >= 0 && process.argv[i + 1] ? path.resolve(process.argv[i + 1]) : null
}

const SRC = argValue('--src') || DEFAULT_SRC
const OUT = argValue('--out') || DEFAULT_OUT
if (!existsSync(SRC)) {
  console.error('缺少真题档案室成品：' + SRC + '\n请先在 考研数学第二大脑/v2 下运行 python3 build_qbank.py')
  process.exit(1)
}

let html = readFileSync(SRC, 'utf-8')
const origBytes = Buffer.byteLength(html)

function mustReplace(from, to, label) {
  if (!html.includes(from)) throw new Error('源文件缺少预期片段（' + label + '）：' + from.slice(0, 60))
  html = html.replace(from, to)
}

/* 1. Google Fonts 非阻塞：媒体先设 print，加载完再切回 all；被墙也只是不加载字体，不卡首屏 */
{
  const re = /<link rel="stylesheet" href="(https:\/\/fonts\.googleapis\.com\/[^"]+)">/
  if (!re.test(html)) throw new Error('源文件里找不到 Google Fonts 链接')
  html = html.replace(re, '<link rel="stylesheet" href="$1" media="print" onload="this.media=\'all\'">')
}

/* 2. 标题 + 内联 favicon（避免浏览器请求 /favicon.ico 404） */
mustReplace('<title>考研数学真题档案室</title>', '<title>黎曼刷题 · 真题档案室</title>', 'title')
{
  const favicon =
    "<link rel=\"icon\" href=\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 64 64'%3E%3Crect width='64' height='64' rx='14' fill='%23a6342a'/%3E%3Ctext x='32' y='46' font-size='36' font-family='Songti SC,SimSun,serif' font-weight='700' text-anchor='middle' fill='%23fffdf8'%3E%E7%9C%9F%3C/text%3E%3C/svg%3E\">"
  mustReplace('<meta charset="utf-8">', '<meta charset="utf-8">\n' + favicon, 'charset meta')
}
mustReplace("document.title = '考研数学真题档案室';", "document.title = '黎曼刷题 · 真题档案室';", 'document.title')

/* 3. 隐藏线上不可用的图片搜题入口，文案同步去掉 */
mustReplace(
  '也可以拍照或上传图片搜题，或按卷别、题型、考点筛选',
  '或按卷别、题型、考点筛选',
  '搜题说明文案',
)

/* 4. 样式：账号条 + 隐藏图片搜题入口 */
const css = [
  '/* ---- 黎曼刷题登录版注入 ---- */',
  '.imgbtns{display:none!important}',
  '.rb-acct{display:flex;align-items:center;gap:6px;margin-left:auto;font-size:12px;color:var(--ink-3);white-space:nowrap}',
  '.rb-acct .rb-ico{width:22px;height:22px;border-radius:50%;background:var(--ink);color:var(--card);display:grid;place-items:center;font-size:11px;font-weight:700;flex:none}',
  '.rb-acct .rb-user{max-width:150px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--ink-2);font-weight:600}',
  '.rb-acct button{font:inherit;font-size:12px;line-height:1.2;color:var(--ink-2);background:var(--card);border:1px solid var(--line);border-radius:8px;padding:4px 10px;cursor:pointer}',
  '.rb-acct button:disabled{opacity:.5}',
  '@media (max-width:640px){.rb-acct{margin-left:0;justify-content:flex-end}}',
  '@media print{.rb-acct{display:none!important}}',
  '',
].join('\n')
mustReplace('</style>\n</head>', css + '</style>\n</head>', 'style')

/* 5. 账号脚本：放在 <main> 之后、题库数据脚本之前，确保先于主脚本执行 */
const accountScript = `
<script>
/* 黎曼刷题登录版账号隔离：用户名取自 buser Cookie（仅展示名与本地存储命名空间，鉴权看 HttpOnly 的 bsess） */
(function () {
  'use strict';
  function readCookie(name) {
    var parts = ('; ' + document.cookie).split('; ');
    for (var i = 0; i < parts.length; i++) {
      var j = parts[i].indexOf('=');
      if (j > 0 && parts[i].slice(0, j) === name) return parts[i].slice(j + 1);
    }
    return '';
  }
  var USER = '';
  try { USER = decodeURIComponent(readCookie('buser')); } catch (e) { USER = ''; }
  if (!USER) return;

  var PREFIX = 'rb:' + encodeURIComponent(USER) + ':';
  var LS = window.localStorage;
  var proto = Storage.prototype;
  var origGet = proto.getItem, origSet = proto.setItem, origRemove = proto.removeItem;
  var origKey = proto.key, origClear = proto.clear;
  function ns(key) {
    key = String(key);
    return key.indexOf('ekb.') === 0 ? PREFIX + key : key;
  }
  proto.getItem = function (key) { return origGet.call(this, this === LS ? ns(key) : key); };
  proto.setItem = function (key, val) { return origSet.call(this, this === LS ? ns(key) : key, val); };
  proto.removeItem = function (key) { return origRemove.call(this, this === LS ? ns(key) : key); };
  proto.clear = function () {
    if (this !== LS) return origClear.call(this);
    var drop = [];
    for (var i = 0; i < this.length; i++) {
      var k = origKey.call(this, i);
      if (k && k.indexOf(PREFIX) === 0) drop.push(k);
    }
    for (var j = 0; j < drop.length; j++) origRemove.call(this, drop[j]);
  };

  var bar = document.createElement('div');
  bar.className = 'rb-acct';
  bar.id = 'rb-acct';
  var ico = document.createElement('span');
  ico.className = 'rb-ico';
  ico.setAttribute('aria-hidden', 'true');
  ico.textContent = '我';
  var name = document.createElement('span');
  name.className = 'rb-user';
  name.textContent = USER;
  var out = document.createElement('button');
  out.type = 'button';
  out.id = 'rb-logout';
  out.textContent = '退出登录';
  out.addEventListener('click', function () {
    if (!window.confirm('退出登录？学习进度保存在当前浏览器，下次登录同一账号可继续。')) return;
    out.disabled = true;
    fetch('/brush/api/logout', { method: 'POST', credentials: 'same-origin' })
      .catch(function () {})
      .then(function () { location.href = '/brush/'; });
  });
  bar.appendChild(ico);
  bar.appendChild(name);
  bar.appendChild(out);
  var top = document.querySelector('.topbar-in');
  if (top) top.appendChild(bar);
})();
</script>
`
const mainMarker = '<main id="app"></main>'
mustReplace(mainMarker, mainMarker + '\n' + accountScript, 'main marker')

/* 自检：产物仍含三卷题库与 MathJax，且注入脚本不会截断页面 */
for (const need of ['id="bank-1"', 'id="bank-2"', 'id="bank-3"', 'id="tex-1"', 'MathJax', 'rb-acct']) {
  if (!html.includes(need)) throw new Error('产物缺少：' + need)
}
if (/<\/script\s*<\/script>/i.test(html)) throw new Error('产物里出现空的结束标签，注入可能破坏了结构')

mkdirSync(path.dirname(OUT), { recursive: true })
writeFileSync(OUT, html, 'utf-8')
const outBytes = statSync(OUT).size
console.log('写出 ' + OUT)
console.log('  ' + (origBytes / 1048576).toFixed(2) + ' MB → ' + (outBytes / 1048576).toFixed(2) + ' MB（部署后服务端按 br/gzip 压缩传输）')

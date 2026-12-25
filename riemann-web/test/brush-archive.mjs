/**
 * 「黎曼刷题 · 真题档案室」登录版端到端浏览器冒烟测试（Playwright，手机尺寸 390×844）。
 *
 * 跑法：node test/brush-archive.mjs（在 riemann-web/ 下；先 node build-archive.mjs 产出 dist）
 * 自起临时服务（独立临时库 + 8794 端口），走真实链路：
 *   管理员补货 → 持久发货链接 → 激活注册 → /brush/app 登录墙与真题档案室 →
 *   首页 / 题目与 MathJax / 收藏·错题·做题本 / 章节刷题 / 搜题 / 考点精讲 / 知识图谱 / 错题复习 / 做题本预览 →
 *   按用户名隔离本地存储 → 退出 → 第二个账号互不可见 → 切回原账号数据仍在。
 * 截图写到 /tmp/rw-archive-shots/ 供人工目检（不进仓库）。
 */
import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, rmSync } from 'node:fs'
import { createRequire } from 'node:module'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const WEB = path.resolve(HERE, '..')
const SERVER = path.resolve(WEB, '..', '考研数学第二大脑', 'v2', 'server')
const ARCHIVE = path.join(WEB, 'dist', '黎曼考研刷题-档案室.html')
const MINI = path.join(WEB, 'dist', '黎曼考研刷题.html')
const SHOTS = process.env.RW_ARCHIVE_SHOTS || '/tmp/rw-archive-shots'
const HOME = process.env.HOME
const PW_CANDIDATES = [
  HOME + '/.npm/_npx/6be5d73ef51ff9ce/node_modules/playwright',
  HOME + '/.workbuddy/plugins/cache/codebuddy-plugins-official/playwright-cli/0.1.0/node_modules/playwright',
]
const PW = PW_CANDIDATES.find((p) => existsSync(p))
if (!PW) { console.error('找不到 playwright，候选：' + PW_CANDIDATES.join(' ; ')); process.exit(1) }
const require = createRequire(import.meta.url)
const { chromium } = require(PW)
const CHROME = [
  HOME + '/Library/Caches/ms-playwright/chromium-1234/chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing',
  HOME + '/Library/Caches/ms-playwright/chromium-1232/chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing',
].find((p) => existsSync(p))
if (!CHROME) { console.error('本机 ms-playwright 缓存里没有 chromium'); process.exit(1) }
if (!existsSync(ARCHIVE)) { console.error('缺少 dist/黎曼考研刷题-档案室.html，先运行 node build-archive.mjs'); process.exit(1) }

const PORT = 8794
const BASE = `http://127.0.0.1:${PORT}`
/** 模拟微信内置浏览器（扫一扫打开的页面 UA 带 MicroMessenger）。 */
const WX_UA =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) ' +
  'Mobile/15E148 MicroMessenger/8.0.50(0x1800322d) NetType/WIFI Language/zh_CN'
const TMP = path.join(os.tmpdir(), 'rw-archive-test-' + process.pid)
mkdirSync(TMP, { recursive: true })
mkdirSync(SHOTS, { recursive: true })

let pass = 0, fail = 0
function ok(name, cond, extra) {
  if (cond) { pass++; console.log('  ✓', name) }
  else { fail++; console.log('  ✗', name, extra !== undefined ? JSON.stringify(extra) : '') }
}

const child = spawn(path.join(SERVER, 'node_modules', '.bin', 'tsx'), ['src/index.ts'], {
  cwd: SERVER,
  env: {
    ...process.env,
    PORT: String(PORT),
    HOST: '127.0.0.1',
    JWT_SECRET: 'test-secret-not-for-prod',
    ADMIN_USERNAME: 'admin',
    ADMIN_PASSWORD: 'admin-pass-123',
    FORMULA_DB: path.join(TMP, 'formula.db'),
    BRUSH_DB: path.join(TMP, 'brush.db'),
    BRUSH_HTML: ARCHIVE,
    BRUSH_MINI_HTML: MINI,
  },
  stdio: ['ignore', 'pipe', 'pipe'],
})
let serverLog = ''
child.stdout.on('data', (d) => { serverLog += d })
child.stderr.on('data', (d) => { serverLog += d })

async function waitReady() {
  for (let i = 0; i < 60; i++) {
    try { const r = await fetch(BASE + '/healthz'); if (r.ok) return true } catch { /* not up */ }
    await new Promise((r) => setTimeout(r, 250))
  }
  return false
}

async function shot(page, name) {
  await page.screenshot({ path: path.join(SHOTS, name + '.png'), fullPage: false })
}

let browser
try {
  ok('临时服务启动', await waitReady(), serverLog.slice(-300))

  // 管理员补货 3 个一次性激活码
  const login = await fetch(BASE + '/api/login', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: 'admin', password: 'admin-pass-123' }),
  })
  const adminSet = login.headers.getSetCookie ? login.headers.getSetCookie() : [login.headers.get('set-cookie') || '']
  const adminCookie = adminSet.map((c) => c.split(';')[0]).filter((c) => c.startsWith('fsess='))[0]
  const stock = await fetch(BASE + '/brush/api/admin/redeem-codes', {
    method: 'POST', headers: { 'Content-Type': 'application/json', cookie: adminCookie },
    body: JSON.stringify({ count: 3, max_uses: 1, note: 'archive-e2e' }),
  })
  const stockJson = await stock.json()
  ok('管理员补货 3 个一次性激活码', stock.status === 201 && stockJson.codes.length === 3, stockJson)

  browser = await chromium.launch({ executablePath: CHROME })
  const ctx = await browser.newContext({
    viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, acceptDownloads: true,
  })
  const page = await ctx.newPage()
  const errs = []
  page.on('console', (m) => { if (m.type() === 'error') errs.push('console: ' + m.text()) })
  page.on('pageerror', (e) => errs.push('pageerror: ' + e.message))
  page.on('dialog', (d) => { d.accept().catch(() => {}) })

  /* ================= 1. 微信扫码验证 → 激活注册 → 档案室 ================= */
  await page.goto(BASE + '/brush/redeem', { waitUntil: 'load' })
  await page.waitForSelector('#qrBox[data-url]', { timeout: 10000 })
  await page.waitForFunction(() => {
    const img = document.querySelector('#qr img')
    return !!img && img.complete && img.naturalWidth > 0
  }, null, { timeout: 10000 })
  const qrInfo = await page.evaluate(() => {
    const img = document.querySelector('#qr img')
    return {
      url: location.href,
      verifyUrl: document.getElementById('qrBox').dataset.url,
      hasImg: !!img,
      imgLoaded: !!img && img.complete && img.naturalWidth > 0,
      status: document.getElementById('vstatus').textContent.trim(),
      codeShown: !!document.querySelector('#codeShow'),
    }
  })
  ok('持久链接先显示微信扫码二维码（PNG 图片），不直接发激活码',
    /\/brush\/redeem$/.test(qrInfo.url) && /\/brush\/verify\?t=[a-f0-9]{32}$/.test(qrInfo.verifyUrl) &&
    qrInfo.hasImg && qrInfo.imgLoaded && /等待微信扫码/.test(qrInfo.status) && !qrInfo.codeShown, qrInfo)
  await shot(page, '00-scan')
  // 模拟微信「扫一扫」：用微信 UA 打开二维码里的验证地址，原页面轮询到后自动跳转激活页
  const wxScan = await fetch(qrInfo.verifyUrl, { headers: { 'user-agent': WX_UA } })
  const wxScanHtml = await wxScan.text()
  ok('微信扫一扫打开验证地址 → 自动验证成功（无需卖家点确认）', wxScan.status === 200 && wxScanHtml.includes('验证成功'), wxScan.status)
  await page.waitForURL(/\/brush\/redeem\?code=[A-Z0-9]{12}$/, { timeout: 15000 })
  const loc = page.url().replace(BASE, '')
  ok('扫码通过后原页面自动显示一次性激活码', /^\/brush\/redeem\?code=[A-Z0-9]{12}$/.test(loc), loc)
  await page.waitForSelector('#codeShow')
  const redeemInfo = await page.evaluate(() => ({
    url: location.href,
    code: document.getElementById('codeShow').textContent.trim(),
    h1: document.querySelector('.h1, h1').textContent,
    sub: document.querySelector('.sub').textContent,
    ttl: document.getElementById('ttl').textContent.trim(),
    btnDisabled: document.getElementById('btn').disabled,
  }))
  ok('激活页文案已改为真题档案室（1987–2026 真题 · 2761 道）', /真题档案室/.test(redeemInfo.h1) && /2761/.test(redeemInfo.sub) && /1987–2026/.test(redeemInfo.sub), redeemInfo)
  ok('激活码有效提示出现、按钮可点', /一次性激活码有效/.test(redeemInfo.ttl) && redeemInfo.btnDisabled === false, redeemInfo)
  await shot(page, '01-redeem')

  await page.fill('#u', 'stud1')
  await page.fill('#p', 'pass-1234')
  await page.fill('#p2', 'pass-1234')
  await page.click('#btn')
  await page.waitForURL(/\/brush\/app(?:#|\?|$)/, { timeout: 15000 })
  await page.waitForSelector('.hero-t', { timeout: 20000 })
  ok('激活成功后进入 /brush/app 并渲染真题档案室首页', page.url().startsWith(BASE + '/brush/app'), page.url())

  const home = await page.evaluate(() => ({
    title: document.title,
    brand: document.querySelector('.brand-k').textContent,
    brandSub: document.getElementById('brand-sub').textContent,
    hero: document.querySelector('.hero-t').textContent,
    heroD: document.querySelector('.hero-d').textContent,
    stats: Array.from(document.querySelectorAll('.stats .stat')).map((el) => ({
      n: el.querySelector('.stat-n').textContent, u: el.querySelector('.stat-u').textContent,
    })),
    tiles: Array.from(document.querySelectorAll('.tiles .tile-k')).map((el) => el.textContent),
    nav: Array.from(document.querySelectorAll('#mainnav a')).map((el) => el.textContent),
    years: document.querySelectorAll('.books .bk').length,
    user: document.querySelector('.rb-acct .rb-user') ? document.querySelector('.rb-acct .rb-user').textContent : '',
    hasLogout: !!document.getElementById('rb-logout'),
    overflow: document.documentElement.scrollWidth - window.innerWidth,
  }))
  ok('标题与品牌：黎曼刷题 · 真题档案室', /真题档案室/.test(home.title) && home.brand === '真题档案室', { title: home.title, brand: home.brand })
  ok('首页英雄区：1987–2027 历年真题与解析 + 年份书架', /1987–20\d\d 历年真题与解析/.test(home.hero) && home.brandSub.includes('1987–20') && home.years >= 40, { hero: home.hero, years: home.years })
  ok('首页统计：年份 / 真题（去重 2334）/ 章节 23 / 考点 100',
    JSON.stringify(home.stats.map((s) => s.n)) === JSON.stringify(['41', '2334', '23', '100']), home.stats)
  ok('首页 9 个功能入口 + 9 个主导航',
    home.tiles.length === 9 && ['考点精讲', '错题复习', '知识图谱', '章节刷题', '搜索题目', '我的做题本', '随机抽一题', '我的收藏', '学习记录'].every((t) => home.tiles.includes(t)) &&
    home.nav.length === 9 && home.nav.includes('真题库') && home.nav.includes('搜题'), { tiles: home.tiles, nav: home.nav })
  ok('顶栏显示当前账号 stud1 与退出按钮；手机宽度无横向溢出', home.user === 'stud1' && home.hasLogout && home.overflow <= 0, { user: home.user, overflow: home.overflow })
  await shot(page, '02-home')

  /* ================= 2. 题目页：MathJax + 收藏/错题/做题本 ================= */
  await page.goto(BASE + '/brush/app#/1/q?id=2127', { waitUntil: 'load' })
  await page.waitForSelector('.qcard', { timeout: 20000 })
  await page.waitForFunction(() => document.querySelectorAll('.qcard mjx-container').length > 0, { timeout: 25000 }).catch(() => {})
  const qInfo = await page.evaluate(() => ({
    qy: document.querySelector('.qy').textContent,
    opts: document.querySelectorAll('.qcard .opt').length,
    mjx: document.querySelectorAll('.qcard mjx-container').length,
    cards: Array.from(document.querySelectorAll('.ch') || []).length,
    overflow: document.documentElement.scrollWidth - window.innerWidth,
  }))
  ok('题目页：2024 年第 4 题、4 个选项', /2024 · 第 4 题/.test(qInfo.qy) && qInfo.opts === 4, qInfo)
  ok('MathJax 把 LaTeX 排成公式（题干预渲染出 mjx-container）', qInfo.mjx > 0, qInfo.mjx)
  ok('题目页手机宽度无横向溢出', qInfo.overflow <= 0, qInfo.overflow)
  await shot(page, '03-question')

  await page.click('#btn-ans')
  await page.waitForSelector('#card-ans:not([hidden])')
  await page.click('#btn-sol')
  await page.waitForSelector('#card-sol:not([hidden])')
  const ansInfo = await page.evaluate(() => ({
    ans: document.getElementById('card-ans').textContent.trim(),
    sol: document.getElementById('card-sol').textContent.trim().length,
  }))
  ok('查看答案 / 查看解析可展开（答案 B，解析有内容）', /答案/.test(ansInfo.ans) && /B/.test(ansInfo.ans) && ansInfo.sol > 30, ansInfo)

  await page.click('#btn-fav')
  await page.click('#btn-wrong')
  await page.click('#btn-pick')
  const actInfo = await page.evaluate(() => ({
    fav: document.getElementById('btn-fav').getAttribute('aria-pressed'),
    favText: document.getElementById('btn-fav').textContent,
    wrong: document.getElementById('btn-wrong').getAttribute('aria-pressed'),
    pick: document.getElementById('btn-pick').textContent,
  }))
  ok('收藏 / 记入错题本 / 加入做题本 状态切换',
    actInfo.fav === 'true' && /已收藏/.test(actInfo.favText) && actInfo.wrong === 'true' && /已加做题本/.test(actInfo.pick), actInfo)

  /* ================= 3. 本地存储按用户名隔离 ================= */
  const lsInfo = await page.evaluate(() => {
    const rawKeys = Object.keys(localStorage)
    const prefixed = rawKeys.filter((k) => k.indexOf('rb:stud1:ekb.') === 0)
    const bare = rawKeys.filter((k) => k.indexOf('ekb.') === 0)
    return {
      prefixed, bare,
      fav: JSON.parse(localStorage.getItem('ekb.qbank.fav.v1') || 'null'),
      wrong: JSON.parse(localStorage.getItem('ekb.qbank.wrong.v1') || 'null'),
      pick: JSON.parse(localStorage.getItem('ekb.qbank.pick.v1') || 'null'),
      seen: JSON.parse(localStorage.getItem('ekb.qbank.seen.v1') || 'null'),
    }
  })
  ok('localStorage 的 ekb.* 键全部落在 rb:stud1: 命名空间下（无裸键）',
    lsInfo.bare.length === 0 && lsInfo.prefixed.length >= 4 &&
    ['ekb.qbank.fav.v1', 'ekb.qbank.wrong.v1', 'ekb.qbank.pick.v1', 'ekb.qbank.seen.v1'].every((k) => lsInfo.prefixed.includes('rb:stud1:' + k)),
    { prefixed: lsInfo.prefixed, bare: lsInfo.bare })
  ok('收藏 / 错题 / 做题本 / 学习记录 写入正确（id 2127）',
    lsInfo.fav && lsInfo.fav['1'].includes(2127) && lsInfo.wrong && lsInfo.wrong['1'].includes(2127) &&
    Array.isArray(lsInfo.pick) && lsInfo.pick.includes('1:2127') &&
    lsInfo.seen && lsInfo.seen['1'].some((x) => x.id === 2127), { fav: lsInfo.fav, wrong: lsInfo.wrong, pick: lsInfo.pick })

  /* ================= 4. 章节刷题 ================= */
  await page.goto(BASE + '/brush/app#/1/browse', { waitUntil: 'load' })
  await page.waitForSelector('.ch')
  const browseInfo = await page.evaluate(() => ({
    chs: document.querySelectorAll('.ch').length,
    h1: document.querySelector('.h1').textContent,
  }))
  ok('章节刷题：数学一 22 章 + 939 题', browseInfo.chs === 22 && /数学一 · 939 题/.test(browseInfo.h1), browseInfo)
  await page.click('.ch .ch-head')
  await page.waitForSelector('.ch .kps:not([hidden]) .kp')
  const kps = await page.evaluate(() => ({
    kp: document.querySelectorAll('.ch .kps:not([hidden]) .kp').length,
    first: document.querySelector('.ch .kps:not([hidden]) .kp .kp-name').textContent,
  }))
  ok('展开章节显示考点列表', kps.kp >= 1 && kps.first.length > 0, kps)
  await shot(page, '04-browse')
  await page.click('.ch .kps:not([hidden]) .kp')
  await page.waitForSelector('.rows .row')
  const listInfo = await page.evaluate(() => ({
    rows: document.querySelectorAll('.rows .row').length,
    h1: document.querySelector('.h1').textContent,
  }))
  ok('点考点进入题目列表（有题目行）', listInfo.rows >= 1 && listInfo.h1.length > 0, listInfo)

  /* ================= 5. 搜题（关键词可用，图片检索入口已隐藏） ================= */
  await page.goto(BASE + '/brush/app#/1/search?kw=' + encodeURIComponent('极限'), { waitUntil: 'load' })
  await page.waitForSelector('.rows .row', { timeout: 15000 })
  const searchInfo = await page.evaluate(() => {
    const box = document.querySelector('.imgbtns')
    const cam = document.getElementById('s-btn-cam')
    return {
      rows: document.querySelectorAll('.rows .row').length,
      imgDisplay: box ? getComputedStyle(box).display : 'missing',
      camDisplay: cam ? getComputedStyle(cam).display : 'missing',
      lede: document.querySelector('.lede').textContent,
    }
  })
  ok('关键词搜题返回结果（极限）', searchInfo.rows > 0, searchInfo.rows)
  ok('未接入 OCR 的拍照/上传图片搜题入口已隐藏，说明文案已去掉图片搜题',
    searchInfo.imgDisplay === 'none' && !/拍照|上传图片/.test(searchInfo.lede), searchInfo)
  await shot(page, '05-search')

  /* ================= 6. 考点精讲 ================= */
  await page.goto(BASE + '/brush/app#/1/notes', { waitUntil: 'load' })
  await page.waitForSelector('.ch .kps:not([hidden]) .kp')
  const notesInfo = await page.evaluate(() => ({
    chs: document.querySelectorAll('.ch').length,
    kp: document.querySelectorAll('.ch .kps:not([hidden]) .kp').length,
    h1: document.querySelector('.h1').textContent,
  }))
  ok('考点精讲目录：章节分组 + 考点列表', notesInfo.chs >= 20 && notesInfo.kp >= 1 && /考点/.test(notesInfo.h1), notesInfo)
  await page.click('.ch .kps:not([hidden]) .kp')
  await page.waitForSelector('.note-lecture, .note-tagline', { timeout: 15000 })
  await page.waitForTimeout(400)
  const noteInfo = await page.evaluate(() => ({
    lecture: document.querySelectorAll('.note-lecture .nsec').length,
    h1: document.querySelector('.h1').textContent,
    read: localStorage.getItem('ekb.qbank.read.v1'),
  }))
  ok('考点精讲详情：讲义章节渲染 + 已读记录落盘', noteInfo.lecture >= 1 && noteInfo.h1.length > 0 && !!noteInfo.read, noteInfo)
  await shot(page, '06-note')

  /* ================= 7. 知识图谱 ================= */
  await page.goto(BASE + '/brush/app#/1/map', { waitUntil: 'load' })
  await page.waitForSelector('.map-svg', { timeout: 15000 })
  const mapInfo = await page.evaluate(() => ({
    nodes: document.querySelectorAll('.map-svg circle, .map-svg ellipse, .map-svg .map-node').length,
    chips: document.querySelectorAll('.map-chip').length,
    h1: document.querySelector('.h1').textContent,
  }))
  ok('知识图谱：SVG 节点与学科筛选渲染', mapInfo.nodes > 10 && mapInfo.chips >= 4 && /关联图|知识图谱/.test(mapInfo.h1), mapInfo)
  await shot(page, '07-map')

  /* ================= 8. 错题复习（间隔复习） ================= */
  await page.goto(BASE + '/brush/app#/1/review', { waitUntil: 'load' })
  await page.waitForSelector('.srs-grid')
  const revHome = await page.evaluate(() => ({
    due: document.querySelector('.srs-cell.due .srs-n') ? document.querySelector('.srs-cell.due .srs-n').textContent : '',
    start: !!document.querySelector('a[href*="review?go=1"]'),
  }))
  ok('错题复习首页：今日待复习 1 道 + 开始复习入口', revHome.due === '1' && revHome.start, revHome)
  await page.click('a[href*="review?go=1"]')
  await page.waitForSelector('#btn-reveal')
  await page.click('#btn-reveal')
  await page.waitForSelector('.rev-btns .rev-btn')
  const revBtns = await page.evaluate(() => Array.from(document.querySelectorAll('.rev-btns .rev-btn')).map((b) => b.textContent))
  ok('间隔复习：显示答案后出现四档评分（重来/困难/良好/简单）',
    revBtns.length === 4 && /重来/.test(revBtns.join('')) && /简单/.test(revBtns.join('')), revBtns)
  await shot(page, '08-review')

  /* ================= 9. 我的做题本 + 预览 ================= */
  await page.goto(BASE + '/brush/app#/1/export', { waitUntil: 'load' })
  await page.waitForSelector('.h1')
  const expInfo = await page.evaluate(() => ({
    h1: document.querySelector('.h1').textContent,
    picked: document.getElementById('ex-sel-n') ? document.getElementById('ex-sel-n').textContent : '',
  }))
  ok('我的做题本：已选 1 道（前面加入的 2127）', /我的做题本/.test(expInfo.h1) && expInfo.picked === '1', expInfo)
  await page.click('#ex-go')
  await page.waitForSelector('.ws-sheet .ws-q', { timeout: 15000 })
  const wsInfo = await page.evaluate(() => ({
    qs: document.querySelectorAll('.ws-sheet .ws-q').length,
    title: document.querySelector('.ws-title') ? document.querySelector('.ws-title').textContent : '',
    overflow: document.documentElement.scrollWidth - window.innerWidth,
  }))
  ok('做题本预览：1 道题 + 标题 + 手机宽度无横向溢出', wsInfo.qs === 1 && /考研数学真题做题本/.test(wsInfo.title) && wsInfo.overflow <= 0, wsInfo)
  await shot(page, '09-export-preview')

  /* ================= 10. 回首页：统计与「我的收藏/错题」联动 ================= */
  await page.goto(BASE + '/brush/app#/1/', { waitUntil: 'load' })
  await page.waitForSelector('.hero-t')
  const home2 = await page.evaluate(() => {
    const tiles = Array.from(document.querySelectorAll('.tiles .tile')).map((el) => ({
      k: el.querySelector('.tile-k').textContent, t: el.querySelector('.tile-t').textContent,
    }))
    const pick = (k) => tiles.find((t) => t.k === k)
    return {
      fav: pick('我的收藏') ? pick('我的收藏').t : '',
      review: pick('错题复习') ? pick('错题复习').t : '',
      export: pick('我的做题本') ? pick('我的做题本').t : '',
      lastSeen: !!document.querySelector('.cont-card'),
    }
  })
  ok('首页联动：我的收藏 1 道 / 错题复习待复习 1 道 / 做题本已选 1 题',
    home2.fav === '1 道' && /待复习 1 道/.test(home2.review) && /已选 1 题/.test(home2.export), home2)

  await page.reload({ waitUntil: 'load' })
  await page.waitForSelector('.hero-t')
  const persisted = await page.evaluate(() => localStorage.getItem('ekb.qbank.fav.v1'))
  ok('刷新后记录仍在（按用户名命名空间持久化）', !!persisted && persisted.includes('2127'), persisted)

  /* ================= 11. 退出登录 → 登录墙 ================= */
  await page.click('#rb-logout')
  await page.waitForURL(/\/brush\/$/, { timeout: 8000 })
  const cookiesAfterLogout = await ctx.cookies()
  ok('退出登录回到登录页，bsess 与 buser 均已清除',
    /\/brush\/$/.test(page.url()) &&
    !cookiesAfterLogout.some((c) => (c.name === 'bsess' || c.name === 'buser') && c.value !== ''),
    cookiesAfterLogout.map((c) => c.name))
  await shot(page, '10-login')

  await page.goto(BASE + '/brush/app', { waitUntil: 'load' })
  ok('未登录访问 /brush/app 被 302 回登录页', /\/brush\/$/.test(page.url()), page.url())
  await page.goto(BASE + '/brush/mini', { waitUntil: 'load' })
  ok('未登录访问 /brush/mini 也被 302 回登录页', /\/brush\/$/.test(page.url()), page.url())

  /* ================= 12. 第二个账号：同一浏览器互不可见 ================= */
  const usedCode = loc.split('code=')[1]
  const code2 = (stockJson.codes.map((c) => c.code).find((c) => c !== usedCode)) || stockJson.codes[1].code
  await page.goto(BASE + '/brush/redeem?code=' + code2, { waitUntil: 'load' })
  await page.waitForSelector('#codeShow')
  await page.fill('#u', 'stud2')
  await page.fill('#p', 'pass-1234')
  await page.fill('#p2', 'pass-1234')
  await page.click('#btn')
  await page.waitForURL(/\/brush\/app(?:#|\?|$)/, { timeout: 15000 })
  await page.waitForSelector('.hero-t', { timeout: 20000 })
  const stud2 = await page.evaluate(() => {
    const tiles = Array.from(document.querySelectorAll('.tiles .tile')).map((el) => ({
      k: el.querySelector('.tile-k').textContent, t: el.querySelector('.tile-t').textContent,
    }))
    const pick = (k) => tiles.find((t) => t.k === k)
    const rawKeys = Object.keys(localStorage)
    return {
      user: document.querySelector('.rb-acct .rb-user').textContent,
      fav: pick('我的收藏').t,
      seen: pick('学习记录').t,
      rawKeys,
    }
  })
  ok('第二个账号 stud2 登录：顶栏显示 stud2，首页收藏 0 道（看不到 stud1 的记录）',
    stud2.user === 'stud2' && stud2.fav === '0 道' && /^0 道/.test(stud2.seen), { user: stud2.user, fav: stud2.fav, seen: stud2.seen })
  ok('stud2 的本地存储单独落在 rb:stud2: 下，stud1 的原始键仍在',
    stud2.rawKeys.some((k) => k.indexOf('rb:stud2:ekb.') === 0) &&
    stud2.rawKeys.some((k) => k.indexOf('rb:stud1:ekb.qbank.fav.v1') === 0) &&
    !stud2.rawKeys.some((k) => k.indexOf('ekb.') === 0), stud2.rawKeys)
  await shot(page, '11-stud2-home')

  /* ================= 13. 切回 stud1：数据还在 ================= */
  await page.click('#rb-logout')
  await page.waitForURL(/\/brush\/$/, { timeout: 8000 })
  await page.fill('#u', 'stud1')
  await page.fill('#p', 'pass-1234')
  await page.click('#btn')
  await page.waitForURL(/\/brush\/app(?:#|\?|$)/, { timeout: 15000 })
  await page.waitForSelector('.hero-t', { timeout: 20000 })
  const back = await page.evaluate(() => {
    const tiles = Array.from(document.querySelectorAll('.tiles .tile')).map((el) => ({
      k: el.querySelector('.tile-k').textContent, t: el.querySelector('.tile-t').textContent,
    }))
    const pick = (k) => tiles.find((t) => t.k === k)
    return { user: document.querySelector('.rb-acct .rb-user').textContent, fav: pick('我的收藏').t, review: pick('错题复习').t }
  })
  ok('重新登录 stud1：收藏 1 道 / 错题待复习 1 道，进度完好', back.user === 'stud1' && back.fav === '1 道' && /待复习 1 道/.test(back.review), back)

  /* ================= 14. 控制台干净 ================= */
  ok('全程无 console error / pageerror', errs.length === 0, errs.slice(0, 5))
} catch (e) {
  fail++
  console.error('  ✗ 测试中断：' + (e && e.stack ? e.stack : e))
  console.error('--- 服务端日志尾部 ---\n' + serverLog.slice(-800))
} finally {
  if (browser) await browser.close().catch(() => {})
  child.kill('SIGTERM')
  rmSync(TMP, { recursive: true, force: true })
}

console.log('\n结果：' + pass + ' 通过, ' + fail + ' 失败')
process.exit(fail ? 1 : 0)

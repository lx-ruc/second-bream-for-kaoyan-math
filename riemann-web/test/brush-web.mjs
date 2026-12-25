/**
 * 「黎曼考研刷题 · 网页版」端到端浏览器冒烟测试（Playwright + 本机 Chromium，手机尺寸 390×844）。
 *
 * 跑法：node test/brush-web.mjs   （在 riemann-web/ 下；先 node build.mjs 产出 dist）
 * 自起一个临时服务（独立临时数据库 + 8793 端口），走真实链路：
 *   持久发货链接 → 一次性激活码 → 激活注册 → /brush/mini（小程序同款刷题页）→ 刷题 / 报告 / 错题 / 收藏 / 我的 / 扫描 / 备份 / 退出重登。
 * 截图写到 /tmp/rw-shots/ 供人工目检（不进仓库）。
 */
import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, rmSync, writeFileSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const WEB = path.resolve(HERE, '..')
const SERVER = path.resolve(WEB, '..', '考研数学第二大脑', 'v2', 'server')
const HTML = path.join(WEB, 'dist', '黎曼考研刷题.html')
const SHOTS = process.env.RW_SHOTS || '/tmp/rw-shots'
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
if (!existsSync(HTML)) { console.error('缺少 dist/黎曼考研刷题.html，先运行 node build.mjs'); process.exit(1) }

const PORT = 8793
const BASE = `http://127.0.0.1:${PORT}`
/** 模拟微信内置浏览器（扫一扫打开的页面 UA 带 MicroMessenger）。 */
const WX_UA =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) ' +
  'Mobile/15E148 MicroMessenger/8.0.50(0x1800322d) NetType/WIFI Language/zh_CN'
const TMP = path.join(os.tmpdir(), 'rw-test-' + process.pid)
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
    BRUSH_MINI_HTML: HTML,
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

  // 管理员补货 1 个一次性激活码（真实走管理员 API）
  const login = await fetch(BASE + '/api/login', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: 'admin', password: 'admin-pass-123' }),
  })
  const adminCookie = (login.headers.getSetCookie() || []).map((c) => c.split(';')[0]).filter((c) => c.startsWith('fsess='))[0]
  const stock = await fetch(BASE + '/brush/api/admin/redeem-codes', {
    method: 'POST', headers: { 'Content-Type': 'application/json', cookie: adminCookie },
    body: JSON.stringify({ count: 1, max_uses: 1, note: 'e2e' }),
  })
  const stockJson = await stock.json()
  ok('管理员补货成功', stock.status === 201 && stockJson.codes.length === 1, stockJson)

  browser = await chromium.launch({ executablePath: CHROME })
  const ctx = await browser.newContext({
    viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, acceptDownloads: true,
  })
  const page = await ctx.newPage()
  const errs = []
  page.on('console', (m) => { if (m.type() === 'error') errs.push('console: ' + m.text()) })
  page.on('pageerror', (e) => errs.push('pageerror: ' + e.message))

  /* ================= 1. 持久发货链接 → 微信扫码验证 → 激活页 ================= */
  await page.goto(BASE + '/brush/redeem', { waitUntil: 'load' })
  await page.waitForSelector('#qrBox[data-url]', { timeout: 10000 })
  await page.waitForFunction(() => {
    const img = document.querySelector('#qr img')
    return !!img && img.complete && img.naturalWidth > 0
  }, null, { timeout: 10000 })
  const verifyUrl = await page.getAttribute('#qrBox', 'data-url')
  const scanInfo = await page.evaluate(() => ({
    url: location.href,
    hasImg: !!document.querySelector('#qr img'),
    status: document.getElementById('vstatus').textContent.trim(),
  }))
  ok('持久链接先显示微信扫码二维码（PNG 图片），不直接发码',
    /\/brush\/redeem$/.test(scanInfo.url) && /\/brush\/verify\?t=[a-f0-9]{32}$/.test(verifyUrl || '') &&
    scanInfo.hasImg && /等待微信扫码/.test(scanInfo.status), { verifyUrl, ...scanInfo })
  await page.screenshot({ path: path.join(SHOTS, '00-scan.png'), fullPage: false })
  const wxScan = await fetch(verifyUrl, { headers: { 'user-agent': WX_UA } })
  const wxScanHtml = await wxScan.text()
  ok('微信扫一扫 → 自动验证成功', wxScan.status === 200 && wxScanHtml.includes('验证成功'), wxScan.status)
  await page.waitForURL(/\/brush\/redeem\?code=[A-Z0-9]{12}$/, { timeout: 15000 })
  await page.waitForSelector('#codeShow')
  const redeemInfo = await page.evaluate(() => ({
    url: location.href,
    code: document.getElementById('codeShow').textContent.trim(),
    ttl: document.getElementById('ttl').textContent.trim(),
    btnDisabled: document.getElementById('btn').disabled,
  }))
  ok('持久链接自动跳到带一次性激活码的激活页', /\/brush\/redeem\?code=[A-Z0-9]{12}$/.test(redeemInfo.url) && /^[A-Z0-9]{12}$/.test(redeemInfo.code), redeemInfo)
  ok('激活码有效提示出现、按钮可点', /一次性激活码有效/.test(redeemInfo.ttl) && redeemInfo.btnDisabled === false, redeemInfo)
  await shot(page, '01-redeem')

  await page.fill('#u', 'stud1')
  await page.fill('#p', 'pass-1234')
  await page.fill('#p2', 'pass-1234')
  await page.click('#btn')
  await page.waitForURL(/\/brush\/app(?:\?|#|$)/, { timeout: 8000 })
  const landedUrl = page.url()
  await page.goto(BASE + '/brush/mini', { waitUntil: 'load' })
  await page.waitForSelector('.bank-head', { timeout: 8000 })
  ok('激活成功后自动进入 /brush/app（真题档案室），附赠 /brush/mini 可进入小程序同款刷题页', landedUrl.startsWith(BASE + '/brush/app'), landedUrl)

  /* ================= 2. 首页 ================= */
  const home = await page.evaluate(() => ({
    title: document.querySelector('.bank-title').textContent,
    chapters: document.querySelectorAll('.chapter').length,
    groups: document.querySelectorAll('.toc-group').length,
    hasDaily: !!document.querySelector('.daily-card'),
    foot: document.querySelector('.foot-note').textContent,
    overflow: document.documentElement.scrollWidth - window.innerWidth,
    tabs: document.querySelectorAll('.tabbar .tab').length,
  }))
  ok('首页：全部题库 + 3 个部分 + 14 章', home.title === '全部题库' && home.groups === 3 && home.chapters === 14, home)
  ok('首页：每日一练 / 脚注 / 底部 3 个 tab，无横向溢出', home.hasDaily && /公共考点/.test(home.foot) && home.tabs === 3 && home.overflow <= 0, home)
  await shot(page, '02-home')

  // 切换题库：高等数学 → 43 题（章节 6 个）
  await page.click('[data-act="home-bank"]')
  await page.waitForSelector('.opt-list .opt-item')
  await page.click('.opt-item[data-value="gaoshu"]')
  await page.waitForFunction(() => document.querySelector('.bank-title').textContent === '高等数学')
  const gaoshu = await page.evaluate(() => ({
    chapters: document.querySelectorAll('.chapter').length,
    sub: document.querySelector('.bank-sub-text').textContent,
  }))
  ok('切换题库到高等数学：6 章 / 共 43 题', gaoshu.chapters === 6 && /共 43/.test(gaoshu.sub), gaoshu)
  // 折回全部题库
  await page.click('[data-act="home-bank"]')
  await page.waitForSelector('.opt-list .opt-item')
  await page.click('.opt-item[data-value="all"]')
  await page.waitForFunction(() => document.querySelector('.bank-title').textContent === '全部题库')

  /* ================= 3. 章节练习：答错一题、答对一题、答题卡跳题、报告 ================= */
  await page.click('.chapter[data-key="gs1"]')
  await page.waitForSelector('.prac-nav')
  const q1 = await page.evaluate(() => ({
    title: document.querySelector('.prac-title').textContent,
    index: document.querySelector('.prac-index').textContent,
    options: document.querySelectorAll('.option').length,
    hasLim: !!document.querySelector('.mb-lim'),
    simScore: (document.querySelector('.similar-score') || {}).textContent,
    simLevel: (document.querySelector('.similar-level') || {}).textContent,
  }))
  ok('章节练习页：标题 / 1/8 / 选项 / 极限公式块 / 真题相似度', q1.title === '函数、极限与连续' && q1.index === '1/8' && q1.options === 4 && q1.hasLim && /%$/.test(q1.simScore || '') && !!q1.simLevel, q1)
  await shot(page, '03-practice-question')

  // gs1-01 正确答案是 C(下标 2)，选 A → 答错
  await page.click('.option[data-key="0"]')
  await page.waitForSelector('.compare')
  const afterWrong = await page.evaluate(() => ({
    wrongOpt: document.querySelectorAll('.option.wrong').length,
    rightOpt: document.querySelectorAll('.option.right').length,
    my: document.querySelector('.compare-item:nth-child(3) b').textContent,
    score: document.querySelector('.session-score b').textContent,
    tip: document.querySelector('.score-note').textContent,
    hasAnalysis: !!document.querySelector('.analysis'),
    flash: !!document.querySelector('.analysis'),
  }))
  ok('答错：标红错选项 + 标绿正确项 + 你的答案 A + 本轮 -5', afterWrong.wrongOpt === 1 && afterWrong.rightOpt === 1 && afterWrong.my === 'A' && afterWrong.score === '−5', afterWrong)
  ok('答错：解析出现、得分提示「答错扣 5 分」', afterWrong.hasAnalysis && /扣 5 分/.test(afterWrong.tip), afterWrong)
  await shot(page, '04-practice-answered')

  // 展开真题相似度：Top3 条目
  await page.click('[data-act="prac-similar"]')
  await page.waitForSelector('.similar-item')
  const sim = await page.evaluate(() => ({
    items: document.querySelectorAll('.similar-item').length,
    scores: Array.from(document.querySelectorAll('.similar-item-score')).map((el) => el.textContent),
    topics: document.querySelectorAll('.similar-topic').length,
    note: document.querySelector('.similar-note').textContent,
  }))
  ok('真题相似度展开：3 条相似真题 + 考点标签 + 说明', sim.items === 3 && sim.scores.every((s) => /%$/.test(s)) && sim.topics > 0 && /仅供复习参考/.test(sim.note), sim)
  await shot(page, '05-practice-similar')

  // 收藏本题
  await page.click('[data-act="prac-fav"]')
  await page.waitForFunction(() => document.querySelector('.tool-btn.fav-on') !== null)
  ok('收藏按钮点亮 ★', await page.evaluate(() => document.querySelector('.tool-btn.fav-on b').textContent === '★'))

  // 下一题：gs1-02 正确答案 B(下标 1)，选 B → 答对 +15（基础/强化按 level）
  await page.click('[data-act="prac-next"]')
  await page.waitForFunction(() => document.querySelector('.prac-index').textContent === '2/8')
  await page.click('.option[data-key="1"]')
  await page.waitForSelector('.compare')
  const afterRight = await page.evaluate(() => ({
    my: document.querySelector('.compare-item:nth-child(3) b').textContent,
    cls: document.querySelector('.compare-item:nth-child(3) b').className,
    score: document.querySelector('.session-score b').textContent,
    rightOpt: document.querySelectorAll('.option.right').length,
  }))
  ok('答对：本轮变为 +10（-5 + 15），你的答案 B 标绿', afterRight.my === 'B' && /right/.test(afterRight.cls) && afterRight.score === '+10' && afterRight.rightOpt === 1, afterRight)

  // 答题卡：10 个格子（8 题章节，图例 1 对 1 错），跳到第 8 题完成
  await page.click('[data-act="prac-card"]')
  await page.waitForSelector('.card-grid')
  const card = await page.evaluate(() => ({
    cells: document.querySelectorAll('.card-cell').length,
    rights: document.querySelectorAll('.card-cell.right').length,
    wrongs: document.querySelectorAll('.card-cell.wrong').length,
    legend: document.querySelector('.sheet-legend').textContent.replace(/\s+/g, ''),
  }))
  ok('答题卡：8 个题号格，已答对/错各 1', card.cells === 8 && card.rights === 1 && card.wrongs === 1 && /答对1/.test(card.legend) && /答错1/.test(card.legend), card)
  await shot(page, '06-answer-card')
  await page.click('.card-cell[data-index="7"]')
  await page.waitForFunction(() => document.querySelector('.prac-index').textContent === '8/8')
  // 第 8 题（gs1-08 答案 A）：答对 +20，最后一题主按钮变成「完成」
  const beforeLast = await page.evaluate(() => document.querySelector('.tool-main').textContent)
  ok('最后一题未答时主按钮为「提交」', beforeLast === '提交', beforeLast)
  await page.click('.option[data-key="0"]')
  await page.waitForSelector('.compare')
  const lastBtn = await page.evaluate(() => document.querySelector('.tool-main').textContent)
  ok('最后一题作答后主按钮显示「完成」', lastBtn === '完成', lastBtn)
  await page.click('[data-act="prac-next"]')
  await page.waitForSelector('.result-head')
  const result = await page.evaluate(() => ({
    accuracy: document.querySelector('.score-row .big b').textContent,
    stats: Array.from(document.querySelectorAll('.result-head .stat')).map((el) => el.textContent.replace(/\s+/g, '')),
    level: document.querySelector('.level-tag').textContent,
    rank: document.querySelector('.rank-chip').textContent,
    total: document.querySelector('.score-main b').textContent,
    rankTip: document.querySelector('.rank-tip').textContent,
    today: document.querySelector('.today-num').textContent.trim(),
    overflow: document.documentElement.scrollWidth - window.innerWidth,
  }))
  ok('答题报告：正确率 67%，3 题 / 对 2 / 错 1 / 本轮 +30', result.accuracy === '67' && result.stats.join('|') === '3试题|2答对|1答错|+30本轮得分', result)
  // 累计总分最低为 0：第一题答错扣的 5 分不会让总分变负，所以累计是 15 + 20 = 35
  ok('答题报告：段位「起步」、累计 35 分、还差 45 分升筑基、今日已练 3/20', result.rank === '起步' && result.total === '35' && /还差 45 分升到「筑基」/.test(result.rankTip) && /^3 \/ 20/.test(result.today), result)
  ok('答题报告无横向溢出', result.overflow <= 0, result.overflow)
  await shot(page, '07-result')

  /* ================= 4. 错题集：自动收录 → 查看 → 移出 ================= */
  await page.click('[data-act="result-wrong"]')
  await page.waitForSelector('.sub-head')
  const wrong1 = await page.evaluate(() => ({
    sub: document.querySelector('.sh-sub').textContent,
    groups: document.querySelectorAll('.group').length,
    name: (document.querySelector('.group-name') || {}).textContent,
    badge: (document.querySelector('.tabbar .badge-dot') || {}).textContent,
  }))
  ok('错题集自动收录 1 道错题（函数、极限与连续）', wrong1.groups === 1 && wrong1.name === '函数、极限与连续' && /共 1 道错题/.test(wrong1.sub) && wrong1.badge === '1', wrong1)
  await page.click('[data-act="wrong-view"]')
  await page.waitForSelector('.detail-item')
  const detail = await page.evaluate(() => ({
    stem: document.querySelector('.detail-stem').textContent,
    opts: document.querySelectorAll('.detail-item .detail-option').length,
    ans: document.querySelectorAll('.detail-item .detail-option.ans').length,
    analysis: document.querySelector('.detail-analysis').textContent,
    times: document.querySelector('.detail-times').textContent,
  }))
  ok('查看错题：题干 + 4 个选项（标出正确答案 1 个）+ 解析 + 错 1 次', /求下列极限/.test(detail.stem) && detail.opts === 4 && detail.ans === 1 && detail.analysis.length > 5 && detail.times === '错 1 次', detail)
  await shot(page, '08-wrong')

  // 重练错题 → 进入错题重练会话 → 返回（未作答不弹确认）
  await page.click('[data-act="wrong-redo"]')
  await page.waitForSelector('.prac-nav')
  ok('重练错题进入会话（标题带 · 重练）', (await page.evaluate(() => document.querySelector('.prac-title').textContent)) === '函数、极限与连续 · 重练')
  await page.click('[data-act="prac-back"]')
  await page.waitForSelector('.sub-head')
  ok('未作答返回直接回到错题集', page.url().endsWith('#/wrong'), page.url())

  // 移出错题（先取消再确认）
  await page.click('[data-act="wrong-remove"]')
  await page.waitForSelector('.modal .btn.ghost')
  await page.click('.modal .btn.ghost')
  await page.waitForFunction(() => !document.querySelector('.modal'))
  ok('移出确认弹窗点「取消」后错题仍在', (await page.evaluate(() => document.querySelectorAll('.group').length)) === 1)
  await page.click('[data-act="wrong-remove"]')
  await page.waitForSelector('.modal .btn.danger')
  await page.click('.modal .btn.danger')
  await page.waitForSelector('.state-title')
  ok('确认移出后错题集为空态', /错题集是空的/.test(await page.evaluate(() => document.querySelector('.state-title').textContent)))
  await shot(page, '09-wrong-empty')

  /* ================= 5. 收藏夹 ================= */
  await page.click('[data-act="wrong-go-practice"]')
  await page.waitForSelector('.bank-head')
  ok('错题空态「去刷题」回首页', page.url().endsWith('#/home'))
  await page.click('[data-act="home-fav"]')
  await page.waitForSelector('.fav-item')
  ok('收藏夹有 1 道题（上文收藏的 gs1-01）', page.url().endsWith('#/favorite') && (await page.evaluate(() => document.querySelectorAll('.fav-item').length)) === 1)
  await page.click('.fav-toggle')
  await page.waitForSelector('.fav-detail')
  const fav = await page.evaluate(() => ({
    options: document.querySelectorAll('.fav-detail .detail-option').length,
    ans: document.querySelectorAll('.fav-detail .detail-option.ans').length,
    analysis: document.querySelector('.fav-detail .detail-analysis').textContent.length,
    btn: document.querySelector('[data-act="fav-practice"]').textContent,
  }))
  ok('收藏展开：选项 / 正确答案 / 解析 / 练习按钮', fav.options === 4 && fav.ans === 1 && fav.analysis > 5 && /练习收藏的 1 道题/.test(fav.btn), fav)
  await shot(page, '10-favorite')
  await page.click('[data-act="fav-back"]')
  await page.waitForSelector('.bank-head')

  /* ================= 6. 我的：六维能力图谱 / 近 7 天 / 目标 / 导出 ================= */
  await page.click('.tab[data-href="#/profile"]')
  await page.waitForSelector('.radar-card')
  await page.waitForTimeout(300)
  const profile = await page.evaluate(() => {
    const cv = document.getElementById('radar-canvas')
    const ctx = cv.getContext('2d')
    const data = ctx.getImageData(0, 0, cv.width, cv.height).data
    let painted = 0
    for (let i = 3; i < data.length; i += 4) if (data[i] > 0) painted++
    return {
      labels: Array.from(document.querySelectorAll('.radar-label .n')).map((el) => el.textContent),
      values: Array.from(document.querySelectorAll('.radar-label .v')).map((el) => el.textContent),
      painted: painted,
      canvasW: cv.width,
      stats: Array.from(document.querySelectorAll('.hero .stat')).map((el) => el.textContent.replace(/\s+/g, '')),
      weekCols: document.querySelectorAll('.chart-col').length,
      weekOn: document.querySelectorAll('.chart-bar.on').length,
      menu: document.querySelectorAll('.menu-item').length,
      overflow: document.documentElement.scrollWidth - window.innerWidth,
    }
  })
  ok('我的：六维标签齐全（计算/解题/知识/应变/选填/大题）', profile.labels.join(',') === '计算能力,解题能力,知识储备,应变能力,选填能力,大题能力', profile.labels)
  ok('我的：雷达图 canvas 已绘制', profile.painted > 500 && profile.canvasW > 200, { painted: profile.painted, w: profile.canvasW })
  ok('我的：已做 3 / 正确率 67% / 错题 0 / 收藏 1', profile.stats.join('|') === '3已做|67%正确率|0错题|1收藏', profile.stats)
  ok('我的：近 7 天 7 根柱、今天有数据、无横向溢出', profile.weekCols === 7 && profile.weekOn >= 1 && profile.menu === 9 && profile.overflow <= 0, profile)
  await shot(page, '11-profile')

  // 能力口径弹窗
  await page.click('[data-act="profile-rules"]')
  await page.waitForSelector('.modal')
  const rules = await page.evaluate(() => document.querySelector('.modal .m-body').textContent)
  ok('算法口径弹窗列出 6 条', /计算能力/.test(rules) && /大题能力/.test(rules) && (rules.match(/\d\./g) || []).length === 6, rules.slice(0, 60))
  await page.click('.modal .btn')
  await page.waitForFunction(() => !document.querySelector('.modal'))

  // 每日目标改为 30
  await page.click('[data-act="profile-goal"]')
  await page.waitForSelector('.opt-list .opt-item')
  await page.click('.opt-item[data-value="30"]')
  await page.waitForFunction(() => document.querySelector('.today-num').textContent.indexOf('/ 30') >= 0)
  ok('每日刷题目标改为 30 题 / 天', /30 题 \/ 天/.test(await page.evaluate(() => document.querySelector('[data-act="profile-goal"]').textContent)))

  // 导出备份
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.click('[data-act="profile-export"]'),
  ])
  const dlPath = path.join(TMP, 'backup.json')
  await download.saveAs(dlPath)
  const backup = JSON.parse(readFileSync(dlPath, 'utf-8'))
  ok('导出备份 JSON：含记录 / 错题 / 收藏 / 统计', backup.app === 'riemann-brush-web' && Object.keys(backup.records).length === 3 && backup.favorite.length === 1 && backup.stats.dailyGoal === 30, { records: Object.keys(backup.records).length, fav: backup.favorite.length, goal: backup.stats.dailyGoal })

  // 清空做题记录（保留错题与收藏）
  await page.click('[data-act="profile-reset"]')
  await page.waitForSelector('.modal .btn.danger')
  await page.click('.modal .btn.danger')
  await page.waitForFunction(() => document.querySelector('.hero .stat b').textContent === '0')
  const afterReset = await page.evaluate(() => ({
    stats: Array.from(document.querySelectorAll('.hero .stat')).map((el) => el.textContent.replace(/\s+/g, '')),
  }))
  ok('清空做题记录：已做归零、收藏保留', afterReset.stats[0] === '0已做' && afterReset.stats[3] === '1收藏', afterReset)

  // 导入刚才的备份恢复
  await page.setInputFiles('#import-file', dlPath)
  await page.waitForSelector('.modal .btn.danger')
  await page.click('.modal .btn.danger')
  await page.waitForFunction(() => document.querySelector('.hero .stat b').textContent === '3')
  ok('导入备份：做题记录恢复为 3 题', true)

  /* ================= 7. 扫描做题 ================= */
  await page.click('.tab[data-href="#/home"]')
  await page.waitForSelector('.bank-head')
  await page.click('[data-act="home-scan"]')
  await page.waitForSelector('.scan-wrap')
  const paper = '/tmp/rw-paper.jpg'
  await page.setInputFiles('#scan-file', paper)
  await page.waitForSelector('#scan-stage canvas', { timeout: 8000 })
  await page.waitForSelector('.scan-mode.on')
  const scan1 = await page.evaluate(() => {
    const cv = document.querySelector('#scan-stage canvas')
    const ctx = cv.getContext('2d')
    const d = ctx.getImageData(0, 0, cv.width, cv.height).data
    let sum = 0
    for (let i = 0; i < d.length; i += 4) sum += d[i]
    return { w: cv.width, h: cv.height, avg: Math.round(sum / (d.length / 4)), mode: document.querySelector('.scan-mode.on').textContent }
  })
  ok('选图后进入扫描预览（默认增强模式，图像已画出）', scan1.mode === '增强' && scan1.w > 100 && scan1.avg > 30 && scan1.avg < 250, scan1)
  await shot(page, '12-scan-enhance')
  await page.click('.scan-mode[data-mode="binary"]')
  await page.waitForFunction(() => document.querySelector('.scan-mode.on').textContent === '黑白')
  const scan2 = await page.evaluate(() => {
    const cv = document.querySelector('#scan-stage canvas')
    const ctx = cv.getContext('2d')
    const d = ctx.getImageData(0, 0, cv.width, cv.height).data
    const seen = {}
    for (let i = 0; i < d.length; i += 4) seen[d[i]] = 1
    return Object.keys(seen).map(Number)
  })
  ok('黑白模式：像素只剩 0 与 255（大津二值化）', scan2.length === 2 && scan2.includes(0) && scan2.includes(255), scan2)
  await shot(page, '13-scan-binary')
  await page.click('[data-act="scan-save"]')
  await page.waitForSelector('.scan-thumb')
  const scans = await page.evaluate(() => ({
    count: document.querySelectorAll('.scan-thumb').length,
    cap: document.querySelector('.scan-thumb .cap').textContent.replace(/\s+/g, ' '),
  }))
  ok('保存到我的扫描：出现 1 张缩略图（黑白）', scans.count === 1 && /黑白/.test(scans.cap), scans)
  await page.click('.scan-thumb img')
  await page.waitForSelector('.modal-img')
  ok('点击缩略图弹出大图预览', (await page.evaluate(() => document.querySelector('.modal-img').src.slice(0, 23))) === 'data:image/jpeg;base64,')
  await shot(page, '14-scan-preview')
  await page.click('.modal .btn.ghost')
  await page.waitForFunction(() => !document.querySelector('.modal'))
  await page.click('[data-act="scan-back"]')
  await page.waitForSelector('.bank-head')

  /* ================= 8. 刷新持久化 + 退出重登 + 登录墙 ================= */
  await page.reload({ waitUntil: 'load' })
  await page.waitForSelector('.bank-head')
  const persisted = await page.evaluate(() => ({
    chapterProgress: document.querySelector('.chapter[data-key="gs1"] .chapter-progress').textContent,
    rate: document.querySelector('.chapter[data-key="gs1"] .chapter-rate').textContent,
    keys: Object.keys(localStorage).filter((k) => k.indexOf('rw:stud1:') === 0).length,
  }))
  ok('刷新后进度持久化（本地存储按用户名隔离）', persisted.chapterProgress === '3/8' && /67%/.test(persisted.rate) && persisted.keys >= 3, persisted)

  await page.click('.tab[data-href="#/profile"]')
  await page.waitForSelector('.radar-card')
  await page.click('[data-act="profile-logout"]')
  await page.waitForSelector('.modal .btn.danger')
  await page.click('.modal .btn.danger')
  await page.waitForURL(/\/brush\/$/, { timeout: 8000 })
  ok('退出登录回到刷题登录页', /\/brush\/$/.test(page.url()), page.url())
  await shot(page, '15-login')

  // 直接访问 /brush/app 被登录墙拦住
  await page.goto(BASE + '/brush/app', { waitUntil: 'load' })
  ok('未登录访问 /brush/app 被 302 回登录页', /\/brush\/$/.test(page.url()), page.url())

  // 重新登录
  await page.fill('#u', 'stud1')
  await page.fill('#p', 'pass-1234')
  await page.click('#btn')
  await page.waitForURL(/\/brush\/app(?:\?|#|$)/, { timeout: 8000 })
  await page.goto(BASE + '/brush/mini', { waitUntil: 'load' })
  await page.waitForSelector('.bank-head', { timeout: 8000 })
  const afterLogin = await page.evaluate(() => document.querySelector('.chapter[data-key="gs1"] .chapter-progress').textContent)
  ok('重新登录后进度仍在（3/8）', afterLogin === '3/8', afterLogin)

  // 错误的登录密码提示
  const ctx2 = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true })
  const p2 = await ctx2.newPage()
  await p2.goto(BASE + '/brush/', { waitUntil: 'load' })
  await p2.fill('#u', 'stud1')
  await p2.fill('#p', 'wrong-pass')
  await p2.click('#btn')
  await p2.waitForFunction(() => document.getElementById('err').textContent.length > 0)
  ok('错误密码登录提示「用户名或密码错误」', (await p2.evaluate(() => document.getElementById('err').textContent)) === '用户名或密码错误')
  await ctx2.close()

  /* ================= 9. 控制台干净 ================= */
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

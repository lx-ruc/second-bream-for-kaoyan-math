/**
 * 刷题网页版端到端流程：持久自动发货链接 → 一次性激活码 → 注册 → 登录墙 → 登录 → 与公式背诵隔离。
 * 跑法：npm run test:brush（在 server/ 下）。占用 127.0.0.1:8792，用独立的测试库，不碰正式数据。
 */
import { spawn } from 'node:child_process'
import { rmSync, writeFileSync, mkdtempSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const SERVER = path.resolve(HERE, '..')
const PORT = 8792
const BASE = `http://127.0.0.1:${PORT}`
const TMP = mkdtempSync(path.join(os.tmpdir(), 'brush-flow-'))
const BRUSH_DB = path.join(TMP, 'brush-test.db')
const FORMULA_DB = path.join(TMP, 'formula-test.db')
const FAKE_HTML = path.join(TMP, 'brush-app.html')
writeFileSync(FAKE_HTML, '<!doctype html><title>黎曼刷题 · 真题档案室</title><div id="boot">真题档案室测试页 MARKER_QA_ARCHIVE</div>', 'utf-8')
const FAKE_MINI = path.join(TMP, 'brush-mini.html')
writeFileSync(FAKE_MINI, '<!doctype html><title>黎曼考研刷题</title><div id="boot">小程序版测试页 MARKER_RW_92</div>', 'utf-8')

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
    FORMULA_DB,
    BRUSH_DB,
    BRUSH_HTML: FAKE_HTML,
    BRUSH_MINI_HTML: FAKE_MINI,
  },
  stdio: ['ignore', 'pipe', 'pipe'],
})
let serverLog = ''
child.stdout.on('data', (d) => { serverLog += d })
child.stderr.on('data', (d) => { serverLog += d })

function cookieOf(res, name) {
  const raw = res.headers.getSetCookie ? res.headers.getSetCookie() : [res.headers.get('set-cookie')].filter(Boolean)
  for (const c of raw) {
    const pair = String(c).split(';')[0]
    if (!name || pair.startsWith(name + '=')) return pair
  }
  return ''
}

async function j(url, opts = {}) {
  const res = await fetch(BASE + url, opts)
  let body = null
  try { body = await res.json() } catch { /* html */ }
  return { res, body }
}

async function waitReady() {
  for (let i = 0; i < 40; i++) {
    try {
      const r = await fetch(BASE + '/healthz')
      if (r.ok) return true
    } catch { /* not up yet */ }
    await new Promise((r) => setTimeout(r, 250))
  }
  return false
}

const post = (url, body, cookie) => j(url, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json', ...(cookie ? { cookie } : {}) },
  body: JSON.stringify(body),
})

try {
  ok('服务启动', await waitReady(), serverLog.slice(-400))

  // ---- 页面 ----
  const loginPage = await fetch(BASE + '/brush')
  const loginHtml = await loginPage.text()
  ok('刷题登录页 /brush 可渲染', loginPage.status === 200 && loginHtml.includes('黎曼考研刷题') && loginHtml.includes('/brush/api/login'))

  const anonApp = await fetch(BASE + '/brush/app', { redirect: 'manual' })
  ok('未登录访问 /brush/app → 302 回刷题登录页', anonApp.status === 302 && anonApp.headers.get('location') === '/brush/')

  const WX_UA =
    'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) ' +
    'Mobile/15E148 MicroMessenger/8.0.50(0x1800322d) NetType/WIFI Language/zh_CN'
  const freshDev = (seed) => 'bdev=' + String(seed).padStart(32, '0').slice(-32)

  const redeemLanding = await fetch(BASE + '/brush/redeem')
  const redeemLandingHtml = await redeemLanding.text()
  ok('持久链接展示微信扫码验证页（不直接发码）',
    redeemLanding.status === 200 && redeemLandingHtml.includes('微信扫码验证') &&
    redeemLandingHtml.includes('/brush/api/verify-ticket') && !/\?code=[A-Z0-9]{12}/.test(redeemLandingHtml))

  const stockEmpty = await post('/brush/api/verify-ticket', {}, freshDev('e1'))
  ok('无库存时申请扫码票据 → stock_empty（页面提示缺货）', stockEmpty.res.status === 200 && stockEmpty.body.status === 'stock_empty', stockEmpty.body)
  const stockEmptyPage = await fetch(BASE + '/brush/redeem?stock=empty')
  ok('缺货提示页可渲染', stockEmptyPage.status === 200 && (await stockEmptyPage.text()).includes('激活码已发放完'))

  // ---- 管理员沿用公式账号 ----
  const adminLogin = await post('/api/login', { username: 'admin', password: 'admin-pass-123' })
  const adminCookie = cookieOf(adminLogin.res, 'fsess')
  ok('公式管理员账号可登录（fsess）', adminLogin.res.status === 200 && adminCookie.startsWith('fsess='), adminLogin.body)

  // 刷题自己的登录接口不认公式账号（独立用户表）
  const crossLogin = await post('/brush/api/login', { username: 'admin', password: 'admin-pass-123' })
  ok('公式管理员账号不能直接登录刷题（用户表隔离）', crossLogin.res.status === 401, crossLogin.body)

  const noAuthStock = await post('/brush/api/admin/redeem-codes', { count: 1 })
  ok('未登录不能给刷题补货 → 401', noAuthStock.res.status === 401, noAuthStock.body)

  const stock = await post('/brush/api/admin/redeem-codes', { count: 4, max_uses: 1, note: '测试批次' }, adminCookie)
  ok('管理员批量生成 4 个刷题一次性激活码 → 201，链接指向 /brush/redeem?code=',
    stock.res.status === 201 && stock.body.codes.length === 4 &&
    stock.body.codes.every((c) => c.url.endsWith('/brush/redeem?code=' + c.code) && c.max_uses === 1 && c.note === '测试批次'),
    stock.body)

  // ---- 持久链接：微信扫码验证 → 自动发码 → 绑定领码浏览器 ----
  const tk1 = await post('/brush/api/verify-ticket', {})
  const dev1 = cookieOf(tk1.res, 'bdev')
  const dev1SetCookies = tk1.res.headers.getSetCookie ? tk1.res.headers.getSetCookie() : [tk1.res.headers.get('set-cookie') || '']
  const dev1Full = dev1SetCookies.find((c) => c.startsWith('bdev=')) || ''
  ok('申请扫码票据：pending + 二维码图片地址 + 微信验证地址，并种下设备 Cookie bdev',
    tk1.res.status === 200 && tk1.body.status === 'pending' && /^[a-f0-9]{32}$/.test(tk1.body.token) &&
    tk1.body.verify_url === BASE + '/brush/verify?t=' + tk1.body.token &&
    tk1.body.qr_url === '/brush/api/verify-qr?t=' + tk1.body.token,
    { status: tk1.body.status, url: tk1.body.verify_url, qr: tk1.body.qr_url })
  const qrPng = await fetch(BASE + tk1.body.qr_url)
  const qrBytes = Buffer.from(await qrPng.arrayBuffer())
  ok('二维码图片接口返回 PNG（手机微信可长按识别）',
    qrPng.status === 200 && /image\/png/.test(qrPng.headers.get('content-type') || '') &&
    qrBytes.length > 500 && qrBytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])),
    { status: qrPng.status, type: qrPng.headers.get('content-type'), bytes: qrBytes.length })
  ok('设备 Cookie bdev：HttpOnly、Path=/brush',
    /^bdev=[a-f0-9]{32}$/.test(dev1) && /Path=\/brush/.test(dev1Full) && /HttpOnly/i.test(dev1Full), dev1Full)
  const tkAgain = await post('/brush/api/verify-ticket', {}, dev1)
  ok('同一浏览器刷新复用同一张票据（不重复占库存）',
    tkAgain.body.token === tk1.body.token && tkAgain.body.status === 'pending', tkAgain.body)

  const stPending = await j('/brush/api/verify-status?t=' + tk1.body.token, { headers: { cookie: dev1 } })
  ok('未扫码前轮询 → pending（不显示激活码）',
    stPending.res.status === 200 && stPending.body.status === 'pending' && !stPending.body.code, stPending.body)
  const otherDev = await j('/brush/api/verify-status?t=' + tk1.body.token, { headers: { cookie: freshDev('a1') } })
  ok('别的设备拿到票据 token 也领不到（403）', otherDev.res.status === 403 && !otherDev.body.code, otherDev.body)

  const plainScan = await fetch(tk1.body.verify_url)
  const plainScanHtml = await plainScan.text()
  ok('非微信浏览器打开验证地址 → 提示请用微信扫一扫，不放行',
    plainScan.status === 200 && plainScanHtml.includes('请用微信') && !plainScanHtml.includes('验证成功'))
  const stAfterPlain = await j('/brush/api/verify-status?t=' + tk1.body.token, { headers: { cookie: dev1 } })
  ok('非微信打开后状态仍为 pending', stAfterPlain.body.status === 'pending', stAfterPlain.body)

  const wxScan1 = await fetch(tk1.body.verify_url, { headers: { 'user-agent': WX_UA } })
  const wxScan1Html = await wxScan1.text()
  const wx1 = cookieOf(wxScan1, 'bwx')
  ok('微信内置浏览器扫码 → 自动验证成功（无需卖家点确认）并种下微信 Cookie bwx',
    wxScan1.status === 200 && wxScan1Html.includes('验证成功') && /^bwx=[a-f0-9]{32}$/.test(wx1), { status: wxScan1.status, cookie: wx1 })

  const st1 = await j('/brush/api/verify-status?t=' + tk1.body.token, { headers: { cookie: dev1 } })
  const alloc1 = st1.body.code
  ok('扫码后原页面轮询 → 自动发放一次性激活码', st1.body.status === 'issued' && /^[A-Z0-9]{12}$/.test(alloc1), st1.body)
  const stReuse = await j('/brush/api/verify-status?t=' + tk1.body.token, { headers: { cookie: dev1 } })
  ok('重复轮询返回同一个激活码（幂等，不多占库存）',
    stReuse.body.status === 'issued' && stReuse.body.code === alloc1, stReuse.body)

  const redeemPage = await fetch(BASE + '/brush/redeem?code=' + alloc1)
  const redeemHtml = await redeemPage.text()
  ok('激活落地页渲染（含激活码与表单）',
    redeemPage.status === 200 && redeemHtml.includes('激活') && redeemHtml.includes('一次性激活码') && redeemHtml.includes('/brush/api/redeem'))

  const stAlloc1 = await j('/brush/api/redeem-status?code=' + alloc1)
  ok('分配到的激活码状态 → 有效且剩 1 次', stAlloc1.body.valid === true && stAlloc1.body.remaining_uses === 1, stAlloc1.body)

  // 第二个设备（全新微信）也走一遍扫码 → alloc2，留作库存列表校验
  const tk2 = await post('/brush/api/verify-ticket', {})
  const dev2 = cookieOf(tk2.res, 'bdev')
  const wxScan2 = await fetch(tk2.body.verify_url, { headers: { 'user-agent': WX_UA } })
  const wx2 = cookieOf(wxScan2, 'bwx')
  ok('第二个微信扫码 → 验证成功', wxScan2.status === 200 && (await wxScan2.text()).includes('验证成功') && /^bwx=/.test(wx2))
  const st2 = await j('/brush/api/verify-status?t=' + tk2.body.token, { headers: { cookie: dev2 } })
  const alloc2 = st2.body.code
  ok('第二个设备扫码后领到不同的激活码',
    st2.body.status === 'issued' && /^[A-Z0-9]{12}$/.test(alloc2) && alloc2 !== alloc1, st2.body)

  // 同一微信（bwx）再扫新票据 → 冷却拦截（默认 24 小时只领一次）
  const dev3 = freshDev('b3')
  const tk3 = await post('/brush/api/verify-ticket', {}, dev3)
  const wxRescan = await fetch(tk3.body.verify_url, { headers: { 'user-agent': WX_UA, cookie: wx1 } })
  const wxRescanHtml = await wxRescan.text()
  ok('同一个微信 24 小时内再次扫码 → 冷却拦截（不放行）',
    wxRescan.status === 200 && wxRescanHtml.includes('近期已验证过') &&
    !wxRescanHtml.includes('验证成功') && !wxRescanHtml.includes('已通过微信扫码验证'), wxRescanHtml.slice(0, 200))
  const st3 = await j('/brush/api/verify-status?t=' + tk3.body.token, { headers: { cookie: dev3 } })
  ok('冷却拦截的票据不会发码', st3.body.status === 'pending' && !st3.body.code, st3.body)

  // 过期票据
  const devExp = freshDev('c4')
  const tkExp = await post('/brush/api/verify-ticket', {}, devExp)
  {
    const Database = (await import(path.join(SERVER, 'node_modules', 'better-sqlite3', 'lib', 'index.js'))).default
    const db = new Database(BRUSH_DB)
    db.prepare('UPDATE brush_verify_tickets SET expires_at = ? WHERE token = ?').run(Date.now() - 1000, tkExp.body.token)
    db.close()
  }
  const stExp = await j('/brush/api/verify-status?t=' + tkExp.body.token, { headers: { cookie: devExp } })
  ok('过期二维码轮询 → expired', stExp.body.status === 'expired' && !stExp.body.code, stExp.body)
  const expScan = await fetch(tkExp.body.verify_url, { headers: { 'user-agent': WX_UA } })
  ok('过期二维码微信扫码 → 提示二维码已过期', expScan.status === 200 && (await expScan.text()).includes('二维码已过期'))

  // ---- 激活：撞名/弱密码不烧码，成功即失效；激活码绑定领码浏览器 ----
  const stolen = await post('/brush/api/redeem', { code: alloc1, username: 'thief1', password: 'thief-pass-1' })
  ok('把领到的激活码拿到别的浏览器注册 → 403 绑定拦截', stolen.res.status === 403 && /绑定/.test(stolen.body.error), stolen.body)
  const stAfterStolen = await j('/brush/api/redeem-status?code=' + alloc1)
  ok('绑定拦截不烧码，激活码仍有效', stAfterStolen.body.valid === true, stAfterStolen.body)

  const badName = await post('/brush/api/redeem', { code: alloc1, username: 'admin', password: 'pass-123' }, dev1)
  ok('保留名 admin 不可注册 → 409 且不烧码', badName.res.status === 409, badName.body)
  const stAfterBadName = await j('/brush/api/redeem-status?code=' + alloc1)
  ok('撞用户名后激活码仍有效', stAfterBadName.body.valid === true, stAfterBadName.body)

  const badPass = await post('/brush/api/redeem', { code: alloc1, username: 'buyer1', password: '123' }, dev1)
  ok('激活时密码过短 → 400 且不烧码', badPass.res.status === 400 && /6-72/.test(badPass.body.error), badPass.body)

  const redeemed = await post('/brush/api/redeem', { code: alloc1, username: 'buyer1', password: 'buyer-pass-1' }, dev1)
  const buyerCookie = cookieOf(redeemed.res, 'bsess')
  ok('凭激活码开通刷题账号 → 201 且自动登录（bsess，Path=/brush）',
    redeemed.res.status === 201 && buyerCookie.startsWith('bsess=') && /Path=\/brush;/.test(redeemed.res.headers.get('set-cookie') || ''),
    { status: redeemed.res.status, setCookie: redeemed.res.headers.get('set-cookie') })

  const buyerMe = await j('/brush/api/me', { headers: { cookie: buyerCookie } })
  const buyerApp = await fetch(BASE + '/brush/app', { headers: { cookie: buyerCookie }, redirect: 'manual' })
  const buyerHtml = await buyerApp.text()
  ok('激活后直接可进 /brush/app（返回真题档案室登录版单文件）',
    buyerMe.res.status === 200 && buyerMe.body.username === 'buyer1' &&
    buyerApp.status === 200 && buyerHtml.includes('MARKER_QA_ARCHIVE'), { me: buyerMe.body, status: buyerApp.status })

  const appSetCookies = buyerApp.headers.getSetCookie ? buyerApp.headers.getSetCookie() : [buyerApp.headers.get('set-cookie') || '']
  const buserCookie = appSetCookies.find((c) => c.startsWith('buser=')) || ''
  ok('/brush/app 写入显示名 Cookie buser（非 HttpOnly，Path=/brush，供页面按用户名隔离本地存储）',
    buserCookie.startsWith('buser=buyer1;') && /Path=\/brush/.test(buserCookie) && !/HttpOnly/i.test(buserCookie), appSetCookies)

  const brApp = await fetch(BASE + '/brush/app', { headers: { cookie: buyerCookie, 'accept-encoding': 'br' } })
  ok('档案室页面支持 brotli 压缩传输', brApp.status === 200 && brApp.headers.get('content-encoding') === 'br' && (await brApp.text()).includes('MARKER_QA_ARCHIVE'), brApp.headers.get('content-encoding'))
  const gzApp = await fetch(BASE + '/brush/app', { headers: { cookie: buyerCookie, 'accept-encoding': 'gzip' } })
  ok('档案室页面支持 gzip 压缩传输', gzApp.status === 200 && gzApp.headers.get('content-encoding') === 'gzip' && (await gzApp.text()).includes('MARKER_QA_ARCHIVE'), gzApp.headers.get('content-encoding'))
  const etag = buyerApp.headers.get('etag') || ''
  const notMod = await fetch(BASE + '/brush/app', { headers: { cookie: buyerCookie, 'if-none-match': etag } })
  ok('档案室页面带 ETag，命中返回 304', etag.startsWith('"') && notMod.status === 304, { etag, status: notMod.status })

  const anonMini = await fetch(BASE + '/brush/mini', { redirect: 'manual' })
  ok('未登录访问 /brush/mini → 302 回刷题登录页', anonMini.status === 302 && anonMini.headers.get('location') === '/brush/')
  const miniApp = await fetch(BASE + '/brush/mini', { headers: { cookie: buyerCookie }, redirect: 'manual' })
  const miniHtml = await miniApp.text()
  ok('登录后可进 /brush/mini（小程序同款刷题页）', miniApp.status === 200 && miniHtml.includes('MARKER_RW_92'), miniApp.status)

  const replayRedeem = await post('/brush/api/redeem', { code: alloc1, username: 'buyer2', password: 'buyer-pass-2' })
  ok('注册成功后同一激活码立即失效（一次一密）',
    replayRedeem.res.status === 400 && /已被使用|刚被用掉/.test(replayRedeem.body.error), replayRedeem.body)
  const stUsed = await j('/brush/api/redeem-status?code=' + alloc1)
  ok('已用激活码状态 → exhausted', stUsed.body.valid === false && stUsed.body.reason === 'exhausted', stUsed.body)

  const enumProbe = await post('/brush/api/redeem', { code: 'ZZZZZZZZZZZZ', username: 'admin', password: 'pass-123' })
  ok('无效激活码不暴露用户名是否存在（先验码后验名）',
    enumProbe.res.status === 400 && /激活码不存在/.test(enumProbe.body.error), enumProbe.body)

  // ---- 隔离：两套 Cookie / 两套权限 ----
  const fsessOnBrushMe = await j('/brush/api/me', { headers: { cookie: adminCookie } })
  ok('公式管理员 Cookie（fsess）不能访问刷题接口 → 401', fsessOnBrushMe.res.status === 401, fsessOnBrushMe.body)
  const bsessOnFormulaMe = await j('/api/me', { headers: { cookie: buyerCookie } })
  ok('刷题用户 Cookie（bsess）不能访问公式接口 → 401', bsessOnFormulaMe.res.status === 401, bsessOnFormulaMe.body)
  const bsessOnFormulaApp = await fetch(BASE + '/app', { headers: { cookie: buyerCookie }, redirect: 'manual' })
  ok('刷题用户 Cookie 进不了公式背诵 /app → 302', bsessOnFormulaApp.status === 302 && bsessOnFormulaApp.headers.get('location') === '/')
  const bsessOnBrushAdmin = await j('/brush/api/admin/redeem-codes', { headers: { cookie: buyerCookie } })
  ok('刷题普通用户不能管理激活码 → 401', bsessOnBrushAdmin.res.status === 401)
  const forgedAdmin = await fetch(BASE + '/brush/api/admin/redeem-codes', { headers: { cookie: 'fsess=' + buyerCookie.split('=')[1] } })
  ok('刷题令牌冒充 fsess 无效（签名密钥不同）→ 401', forgedAdmin.status === 401, forgedAdmin.status)

  // ---- 登录 / 登出 ----
  const loginOk = await post('/brush/api/login', { username: 'buyer1', password: 'buyer-pass-1' })
  ok('刷题账号密码登录 → 200 + bsess', loginOk.res.status === 200 && cookieOf(loginOk.res, 'bsess').startsWith('bsess='), loginOk.body)
  const loginBad = await post('/brush/api/login', { username: 'buyer1', password: 'wrong-pass' })
  ok('密码错误 → 401 且不暴露用户存在性', loginBad.res.status === 401 && /用户名或密码错误/.test(loginBad.body.error), loginBad.body)
  const loginUnknown = await post('/brush/api/login', { username: 'nobody', password: 'wrong-pass' })
  ok('不存在的用户 → 同为 401 统一提示', loginUnknown.res.status === 401 && /用户名或密码错误/.test(loginUnknown.body.error), loginUnknown.body)
  const logout = await fetch(BASE + '/brush/api/logout', { method: 'POST', headers: { cookie: buyerCookie } })
  ok('登出清刷题会话（Max-Age=0）', logout.status === 200 && /bsess=;.*Max-Age=0/.test(logout.headers.get('set-cookie') || ''), logout.headers.get('set-cookie'))
  const logoutCookies = logout.headers.getSetCookie ? logout.headers.getSetCookie() : [logout.headers.get('set-cookie') || '']
  ok('登出同时清掉显示名 Cookie buser', logoutCookies.some((c) => /^buser=;/.test(c) && /Max-Age=0/.test(c) && /Path=\/brush/.test(c)), logoutCookies)

  // ---- 过期激活码 ----
  const stock2 = await post('/brush/api/admin/redeem-codes', { count: 1, max_uses: 1 }, adminCookie)
  const expCode = stock2.body.codes[0].code
  const Database = (await import(path.join(SERVER, 'node_modules', 'better-sqlite3', 'lib', 'index.js'))).default
  const db = new Database(BRUSH_DB)
  db.prepare('UPDATE brush_redeem_codes SET expires_at = ? WHERE code = ?').run(Date.now() - 1000, expCode)
  db.close()
  const expStatus = await j('/brush/api/redeem-status?code=' + expCode)
  const expRedeem = await post('/brush/api/redeem', { code: expCode, username: 'buyer4', password: 'pass-123' })
  ok('过期激活码状态 → expired 且注册被拒',
    expStatus.body.reason === 'expired' && expRedeem.res.status === 400 && /过期/.test(expRedeem.body.error),
    { expStatus: expStatus.body, expRedeem: expRedeem.body })

  // ---- 管理列表 ----
  const list = await j('/brush/api/admin/redeem-codes', { headers: { cookie: adminCookie } })
  ok('管理列表：使用记录与状态正确',
    list.res.status === 200 &&
    list.body.codes.find((c) => c.code === alloc1)?.status === 'exhausted' &&
    list.body.codes.find((c) => c.code === alloc1)?.last_used_by === 'buyer1' &&
    list.body.codes.find((c) => c.code === alloc2)?.status === 'valid' &&
    list.body.codes.find((c) => c.code === expCode)?.status === 'expired',
    list.body.codes)

  // ---- 单 IP 新建票据限流：本 IP 已建 4 张（tk1/tk2/tk3/tkExp），再换新设备连点，应出现 429 busy ----
  let busySeen = false
  for (let i = 0; i < 6; i++) {
    const r = await post('/brush/api/verify-ticket', {}, freshDev('d' + (i + 10)))
    if (r.res.status === 429 && r.body.status === 'busy') busySeen = true
  }
  const busyPage = await fetch(BASE + '/brush/redeem?stock=busy')
  const busyHtml = await busyPage.text()
  const verifyPage = await fetch(BASE + '/brush/redeem')
  const verifyHtml = await verifyPage.text()
  ok('单 IP 新建票据限流 → 429 busy，限流/缺货提示可渲染',
    busySeen && busyPage.status === 200 && busyHtml.includes('频繁') &&
    verifyPage.status === 200 && verifyHtml.includes('频繁'), { busySeen })

  // ---- 公式背诵原有功能不受影响 ----
  const formulaHome = await fetch(BASE + '/')
  ok('公式背诵登录页照常渲染', formulaHome.status === 200 && (await formulaHome.text()).includes('公式随身背'))
  const formulaMe = await j('/api/me', { headers: { cookie: adminCookie } })
  ok('公式管理员会话照常有效', formulaMe.res.status === 200 && formulaMe.body.admin === true, formulaMe.body)

  // ---- 管理页可渲染 ----
  const adminPage = await fetch(BASE + '/brush/admin')
  const adminHtml = await adminPage.text()
  ok('刷题管理员页 /brush/admin 可渲染', adminPage.status === 200 && adminHtml.includes('/brush/redeem') && adminHtml.includes('/brush/api/admin/redeem-codes'))
} finally {
  child.kill('SIGTERM')
  rmSync(TMP, { recursive: true, force: true })
}

console.log('\n结果：' + pass + ' 通过, ' + fail + ' 失败')
if (fail) console.log('--- 服务端日志尾部 ---\n' + serverLog.slice(-1500))
process.exit(fail ? 1 : 0)

/**
 * 端到端流程测试：签发 → 注册（一次性/过期）→ 登录 → /app 登录墙 → 权限。
 * 跑法：npm test（在 server/ 下）。会占用 127.0.0.1:8791 和 data/test.db。
 */
import { spawn } from 'node:child_process'
import { rmSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const SERVER = path.resolve(HERE, '..')
const PORT = 8791
const BASE = `http://127.0.0.1:${PORT}`
const DB = path.join(SERVER, 'data', 'test.db')

rmSync(DB, { force: true })
rmSync(DB + '-wal', { force: true })
rmSync(DB + '-shm', { force: true })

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
    FORMULA_DB: DB,
  },
  stdio: ['ignore', 'pipe', 'pipe'],
})
let serverLog = ''
child.stdout.on('data', (d) => { serverLog += d })
child.stderr.on('data', (d) => { serverLog += d })

function cookieOf(res) {
  const raw = res.headers.get('set-cookie')
  return raw ? raw.split(';')[0] : ''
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

try {
  ok('服务启动', await waitReady(), serverLog.slice(-400))

  // ---- 登录与管理员 ----
  const bad = await j('/api/login', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: 'admin', password: 'wrong!' }),
  })
  ok('错误密码 → 401 且不暴露用户存在性', bad.res.status === 401 && /用户名或密码/.test(bad.body.error), bad.body)

  const admin = await j('/api/login', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: 'admin', password: 'admin-pass-123' }),
  })
  const adminCookie = cookieOf(admin.res)
  ok('管理员登录拿会话 Cookie', admin.res.status === 200 && adminCookie.startsWith('fsess='), admin.body)

  const me = await j('/api/me', { headers: { cookie: adminCookie } })
  ok('/api/me 显示管理员身份', me.res.status === 200 && me.body.admin === true, me.body)

  const noAuth = await j('/api/admin/codes', { method: 'POST' })
  ok('未登录不能签发 → 401', noAuth.res.status === 401, noAuth.body)

  // ---- 登录墙 ----
  const anon = await fetch(BASE + '/app', { redirect: 'manual' })
  ok('未登录访问 /app → 302 回登录页', anon.status === 302 && anon.headers.get('location') === '/')

  // ---- 签发注册码 ----
  const issue = await j('/api/admin/codes', { method: 'POST', headers: { cookie: adminCookie } })
  ok('签发注册码 → 201，链接自动带码，TTL 600s',
    issue.res.status === 201 && issue.body.url.endsWith('/register?code=' + issue.body.code) && issue.body.ttl_sec === 600,
    issue.body)
  const code1 = issue.body.code

  const status1 = await j('/api/code-status?code=' + code1)
  ok('注册码状态查询 → 有效且剩余秒数正确',
    status1.body.valid === true && status1.body.remaining_sec > 590, status1.body)

  // ---- 注册 ----
  const noCode = await j('/api/register', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: 'xiaoming', password: 'pass-123' }),
  })
  ok('缺注册码 → 400', noCode.res.status === 400, noCode.body)

  const badCode = await j('/api/register', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: 'xiaoming', password: 'pass-123', code: 'ZZZZZZZZZZZZ' }),
  })
  ok('不存在的码 → 400', badCode.res.status === 400 && /不存在/.test(badCode.error || badCode.body.error), badCode.body)

  const taken = await j('/api/register', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: 'admin', password: 'pass-123', code: code1 }),
  })
  ok('用户名被占 → 409，且不烧码', taken.res.status === 409, taken.body)

  const reg = await j('/api/register', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: 'xiaoming', password: 'pass-123', code: code1 }),
  })
  const userCookie = cookieOf(reg.res)
  ok('凭码注册成功 → 201 且自动登录', reg.res.status === 201 && userCookie.startsWith('fsess='), reg.body)

  const replay = await j('/api/register', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: 'xiaohong', password: 'pass-456', code: code1 }),
  })
  ok('同一码二次注册被拒（一次性）', replay.res.status === 400 && /已被使用|刚被使用/.test(replay.body.error), replay.body)

  const statusUsed = await j('/api/code-status?code=' + code1)
  ok('已用码状态 → used', statusUsed.body.valid === false && statusUsed.body.reason === 'used', statusUsed.body)

  // ---- 过期逻辑：签新码后把到期时间改成过去 ----
  const issue2 = await j('/api/admin/codes', { method: 'POST', headers: { cookie: adminCookie } })
  const code2 = issue2.body.code
  const Database = (await import(path.join(SERVER, 'node_modules', 'better-sqlite3', 'lib', 'index.js'))).default
  const db = new Database(DB)
  db.prepare('UPDATE reg_codes SET expires_at = ? WHERE code = ?').run(Date.now() - 1000, code2)
  db.close()
  const expired = await j('/api/register', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: 'xiaohong', password: 'pass-456', code: code2 }),
  })
  ok('过期码注册被拒（10 分钟有效期）', expired.res.status === 400 && /过期/.test(expired.body.error), expired.body)
  const statusExp = await j('/api/code-status?code=' + code2)
  ok('过期码状态 → expired', statusExp.body.valid === false && statusExp.body.reason === 'expired', statusExp.body)

  // ---- 用户名规则：2 字中文名 + 全角归一 ----
  const issue3 = await j('/api/admin/codes', { method: 'POST', headers: { cookie: adminCookie } })
  const cn = await j('/api/register', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: '李鑫', password: 'pass-789', code: issue3.body.code }),
  })
  ok('两字中文用户名可注册', cn.res.status === 201 && cn.body.username === '李鑫', cn.body)

  const issue4 = await j('/api/admin/codes', { method: 'POST', headers: { cookie: adminCookie } })
  const fw = await j('/api/register', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: 'ｘｉａｏｑｉａｎ　', password: 'pass-789', code: issue4.body.code }),
  })
  ok('全角用户名自动转半角（ｘｉａｏｑｉａｎ＋全角空格）',
    fw.res.status === 201 && fw.body.username === 'xiaoqian', fw.body)

  const issue5 = await j('/api/admin/codes', { method: 'POST', headers: { cookie: adminCookie } })
  const badChar = await j('/api/register', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: '小明！', password: 'pass-789', code: issue5.body.code }),
  })
  ok('非法字符报错点名具体字符且不烧码（全角！已归一为半角）',
    badChar.res.status === 400 && /「!」/.test(badChar.body.error), badChar.body)
  const afterBad = await j('/api/code-status?code=' + issue5.body.code)
  ok('被拒后码仍有效', afterBad.body.valid === true, afterBad.body)

  // ---- 普通用户权限 ----
  const appPage = await fetch(BASE + '/app', { headers: { cookie: userCookie }, redirect: 'manual' })
  const appHtml = await appPage.text()
  ok('登录后 /app 放行公式背诵页（含标题与 KaTeX）',
    appPage.status === 200 && appHtml.includes('公式背诵') && appHtml.includes('katex'), { status: appPage.status })

  const userIssue = await j('/api/admin/codes', { method: 'POST', headers: { cookie: userCookie } })
  ok('普通用户签发 → 403', userIssue.res.status === 403, userIssue.body)

  const codeList = await j('/api/admin/codes', { headers: { cookie: adminCookie } })
  ok('管理列表：记录与状态正确',
    codeList.res.status === 200 && codeList.body.codes.length === 5 &&
    codeList.body.codes.find((c) => c.code === code1).status === 'used' &&
    codeList.body.codes.find((c) => c.code === code2).status === 'expired',
    codeList.body.codes)

  // ---- 自动发货：持久链接 → 随机一次性激活码 → 注册即失效 ----
  const stockEmpty = await fetch(BASE + '/redeem', { redirect: 'manual' })
  ok('无库存时持久链接 → 缺货页',
    stockEmpty.status === 302 && stockEmpty.headers.get('location') === '/redeem?stock=empty')

  const userStock = await j('/api/admin/redeem-codes', {
    method: 'POST', headers: { cookie: userCookie, 'Content-Type': 'application/json' },
    body: JSON.stringify({ count: 3 }),
  })
  ok('普通用户生成激活码 → 403', userStock.res.status === 403, userStock.body)

  const badStock = await j('/api/admin/redeem-codes', {
    method: 'POST', headers: { cookie: adminCookie, 'Content-Type': 'application/json' },
    body: JSON.stringify({ count: 201 }),
  })
  ok('批量数量越界 → 400', badStock.res.status === 400, badStock.body)

  const stock = await j('/api/admin/redeem-codes', {
    method: 'POST', headers: { cookie: adminCookie, 'Content-Type': 'application/json' },
    body: JSON.stringify({ count: 4, max_uses: 1, note: '测试批次' }),
  })
  ok('批量生成 4 个一次性激活码 → 201，链接指向 /redeem?code=',
    stock.res.status === 201 && stock.body.codes.length === 4 &&
    stock.body.codes.every((c) => c.url.endsWith('/redeem?code=' + c.code) && c.max_uses === 1 && c.note === '测试批次'),
    stock.body)

  const hit1 = await fetch(BASE + '/redeem', { redirect: 'manual' })
  const loc1 = hit1.headers.get('location') || ''
  const reserveCookie = cookieOf(hit1)
  const hit2 = await fetch(BASE + '/redeem', { redirect: 'manual' })
  const loc2 = hit2.headers.get('location') || ''
  ok('持久链接每次点击 → 302 到随机一次性验证码且不重复',
    hit1.status === 302 && /^\/redeem\?code=[A-Z0-9]{12}$/.test(loc1) &&
    hit2.status === 302 && /^\/redeem\?code=[A-Z0-9]{12}$/.test(loc2) && loc1 !== loc2,
    { loc1, loc2 })
  const hitAgain = await fetch(BASE + '/redeem', { redirect: 'manual', headers: { cookie: reserveCookie } })
  ok('同一设备刷新/重复点击返回已预留的同一个验证码（不重复占库存）',
    reserveCookie.startsWith('rres=') && hitAgain.headers.get('location') === loc1,
    { reserveCookie, again: hitAgain.headers.get('location'), loc1 })
  const alloc1 = loc1.split('code=')[1]
  const alloc2 = loc2.split('code=')[1]

  const redeemPage = await fetch(BASE + loc1)
  const redeemHtml = await redeemPage.text()
  ok('激活页渲染（含验证码与表单）',
    redeemPage.status === 200 && redeemHtml.includes('激活') && redeemHtml.includes('一次性激活码'))

  const st1 = await j('/api/redeem-status?code=' + alloc1)
  ok('分配到的激活码状态 → 有效且剩 1 次', st1.body.valid === true && st1.body.remaining_uses === 1, st1.body)

  const badName = await j('/api/redeem', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ code: alloc1, username: 'admin', password: 'pass-123' }),
  })
  ok('激活时用户名被占 → 409 且不烧码', badName.res.status === 409, badName.body)
  const stAfterBadName = await j('/api/redeem-status?code=' + alloc1)
  ok('撞用户名后激活码仍有效', stAfterBadName.body.valid === true, stAfterBadName.body)

  const badPass = await j('/api/redeem', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ code: alloc1, username: 'buyer1', password: '123' }),
  })
  ok('激活时密码过短 → 400 且不烧码',
    badPass.res.status === 400 && /6-72/.test(badPass.body.error), badPass.body)

  const redeemed = await j('/api/redeem', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ code: alloc1, username: 'buyer1', password: 'buyer-pass-1' }),
  })
  const buyerCookie = cookieOf(redeemed.res)
  ok('凭激活码开通账号 → 201 且自动登录', redeemed.res.status === 201 && buyerCookie.startsWith('fsess='), redeemed.body)

  const buyerMe = await j('/api/me', { headers: { cookie: buyerCookie } })
  const buyerApp = await fetch(BASE + '/app', { headers: { cookie: buyerCookie }, redirect: 'manual' })
  ok('激活后直接可进 /app', buyerMe.body.username === 'buyer1' && buyerApp.status === 200, buyerMe.body)

  const replayRedeem = await j('/api/redeem', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ code: alloc1, username: 'buyer2', password: 'buyer-pass-2' }),
  })
  ok('注册成功后同一验证码立即失效',
    replayRedeem.res.status === 400 && /已被使用|刚被用掉/.test(replayRedeem.body.error), replayRedeem.body)
  const stUsed = await j('/api/redeem-status?code=' + alloc1)
  ok('已用验证码状态 → exhausted', stUsed.body.valid === false && stUsed.body.reason === 'exhausted', stUsed.body)

  const missingCode = await j('/api/redeem', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: 'buyer3', password: 'pass-123' }),
  })
  ok('缺激活码 → 400', missingCode.res.status === 400, missingCode.body)

  const enumProbe = await j('/api/redeem', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ code: 'ZZZZZZZZZZZZ', username: 'admin', password: 'pass-123' }),
  })
  ok('无效激活码不暴露用户名是否存在（先验码后验名）',
    enumProbe.res.status === 400 && /激活码不存在/.test(enumProbe.body.error), enumProbe.body)

  // 过期激活码：直接改库把 expires_at 改为过去
  const stock2 = await j('/api/admin/redeem-codes', {
    method: 'POST', headers: { cookie: adminCookie, 'Content-Type': 'application/json' },
    body: JSON.stringify({ count: 1, max_uses: 1 }),
  })
  const expCode = stock2.body.codes[0].code
  const db2 = new Database(DB)
  db2.prepare('UPDATE redeem_codes SET expires_at = ? WHERE code = ?').run(Date.now() - 1000, expCode)
  db2.close()
  const expStatus = await j('/api/redeem-status?code=' + expCode)
  const expRedeem = await j('/api/redeem', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ code: expCode, username: 'buyer4', password: 'pass-123' }),
  })
  ok('过期激活码状态 → expired 且注册被拒',
    expStatus.body.reason === 'expired' && expRedeem.res.status === 400 && /过期/.test(expRedeem.body.error),
    { expStatus: expStatus.body, expRedeem: expRedeem.body })

  const redeemList = await j('/api/admin/redeem-codes', { headers: { cookie: adminCookie } })
  ok('管理激活码列表：使用记录与状态正确',
    redeemList.res.status === 200 &&
    redeemList.body.codes.find((c) => c.code === alloc1)?.status === 'exhausted' &&
    redeemList.body.codes.find((c) => c.code === alloc1)?.last_used_by === 'buyer1' &&
    redeemList.body.codes.find((c) => c.code === alloc2)?.status === 'valid' &&
    redeemList.body.codes.find((c) => c.code === expCode)?.status === 'expired',
    redeemList.body.codes)

  const exhaustedPage = await fetch(BASE + '/redeem?stock=empty')
  const exhaustedHtml = await exhaustedPage.text()
  ok('缺货页渲染', exhaustedPage.status === 200 && exhaustedHtml.includes('stock') && exhaustedHtml.includes('发放完'))

  // 单 IP 新分配限流：已消耗 2 次（hit1/hit2），再连点 5 次新设备，第 7 次应被限流到 busy
  let busySeen = false
  for (let i = 0; i < 5; i++) {
    const r = await fetch(BASE + '/redeem', { redirect: 'manual' })
    if (r.headers.get('location') === '/redeem?stock=busy') busySeen = true
  }
  const busyPage = await fetch(BASE + '/redeem?stock=busy')
  const busyHtml = await busyPage.text()
  ok('单 IP 分配限流 → stock=busy 且提示页可渲染',
    busySeen && busyPage.status === 200 && busyHtml.includes('频繁'), { busySeen })

  // ---- 页面可渲染 ----
  const loginPage = await fetch(BASE + '/')
  const loginHtml = await loginPage.text()
  ok('登录页渲染', loginPage.status === 200 && loginHtml.includes('登录'))
  const regPage = await fetch(BASE + '/register?code=' + code1)
  const regHtml = await regPage.text()
  ok('注册页渲染且含倒计时逻辑', regPage.status === 200 && regHtml.includes('remaining_sec'))

  // ---- 登出 ----
  const out = await j('/api/logout', { method: 'POST', headers: { cookie: userCookie } })
  ok('登出清会话', out.res.status === 200)
} finally {
  child.kill('SIGTERM')
}

console.log('\n结果：' + pass + ' 通过, ' + fail + ' 失败')
if (fail) console.log('--- 服务端日志尾部 ---\n' + serverLog.slice(-1500))
process.exit(fail ? 1 : 0)

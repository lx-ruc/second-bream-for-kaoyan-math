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

/**
 * 认证 API：注册（注册码一次性 + 10 分钟有效）、登录、登出、会话查询、注册码状态。
 */
import type { FastifyInstance } from 'fastify'
import {
  hashPassword,
  verifyPassword,
  signSession,
  setSessionCookie,
  clearSessionCookie,
  getSession,
} from '../auth.js'
import { db, getUserByUsername, createUser, getCode, claimCode } from '../db.js'

const USERNAME_RE = /^[\w一-龥-]{2,24}$/
export const CODE_TTL_MS = 10 * 60 * 1000

/** 全角→半角归一（中文输入法常敲出 ａｂｃ／＿／－），全角空格归一后 trim。 */
function normalizeUsername(raw: string): string {
  return raw
    .replace(/[！-～]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0xFEE0))
    .replace(/　/g, ' ')
    .trim()
}

/** 报错要能指出具体哪个字符不合法，而不是让用户猜。 */
function usernameError(u: string): string | null {
  if (u.length < 2 || u.length > 24) return '用户名需 2-24 个字符（一个汉字算一个）'
  if (USERNAME_RE.test(u)) return null
  const bad = [...new Set([...u].filter((c) => !/[\w一-龥-]/.test(c)))]
  return '用户名含不支持的字符「' + bad.join('」「') + '」，可用中英文、数字、下划线、连字符'
}

/** 登录防爆破：每 IP 10 分钟窗口内最多 8 次失败尝试（公网暴露的必要护栏）。 */
const LOGIN_WINDOW_MS = 10 * 60 * 1000
const LOGIN_MAX_FAILS = 8
const loginFails = new Map<string, number[]>()

function clientIp(req: { headers: Record<string, unknown>; ip?: string }): string {
  // 前面若有反代，取 X-Forwarded-For 第一段；直连时用 socket 对端地址
  const xff = req.headers['x-forwarded-for']
  if (typeof xff === 'string' && xff.length) return xff.split(',')[0].trim()
  return req.ip || 'unknown'
}

function tooManyFails(ip: string): boolean {
  const now = Date.now()
  const list = (loginFails.get(ip) || []).filter((t) => now - t < LOGIN_WINDOW_MS)
  loginFails.set(ip, list)
  return list.length >= LOGIN_MAX_FAILS
}

function recordFail(ip: string): void {
  const list = loginFails.get(ip) || []
  list.push(Date.now())
  loginFails.set(ip, list)
}

interface RegisterBody {
  username?: string
  password?: string
  code?: string
}

/** 占码 + 建用户绑成一个事务：建用户若失败（如并发撞用户名），占码一并回滚，不烧码。 */
const registerTx = db.transaction((code: string, username: string, passwordHash: string) => {
  if (!claimCode(code, username)) return null
  return createUser(username, passwordHash)
})

export async function authRoutes(app: FastifyInstance): Promise<void> {
  app.post<{ Body: RegisterBody }>('/api/register', async (req, reply) => {
    const { password, code } = req.body || {}
    const username = normalizeUsername(String(req.body?.username || ''))
    const uErr = usernameError(username)
    if (uErr) {
      return reply.status(400).send({ error: uErr })
    }
    if (typeof password !== 'string' || password.length < 6 || password.length > 72) {
      return reply.status(400).send({ error: '密码需 6-72 位' })
    }
    if (!code) {
      return reply.status(400).send({ error: '请填写注册码' })
    }
    if (getUserByUsername(username)) {
      return reply.status(409).send({ error: '用户名已被占用' })
    }
    const row = getCode(code)
    if (!row) {
      return reply.status(400).send({ error: '注册码不存在，请向管理员索取' })
    }
    if (row.used_at) {
      return reply.status(400).send({ error: '注册码已被使用，请向管理员索取新的' })
    }
    if (row.expires_at <= Date.now()) {
      return reply.status(400).send({ error: '注册码已过期（有效期 10 分钟），请向管理员重新索取' })
    }
    // 占码与建用户同事务：并发下同一码只有一次成功，失败则回滚不烧码
    const user = registerTx(code, username, hashPassword(password))
    if (!user) {
      return reply.status(400).send({ error: '注册码刚被使用或已过期' })
    }
    setSessionCookie(reply, signSession(user))
    return reply.status(201).send({ username: user.username, admin: !!user.is_admin })
  })

  app.post<{ Body: { username?: string; password?: string } }>('/api/login', async (req, reply) => {
    const ip = clientIp(req)
    if (tooManyFails(ip)) {
      return reply.status(429).send({ error: '尝试过于频繁，请 10 分钟后再试' })
    }
    const { username, password } = req.body || {}
    if (!username || !password) {
      return reply.status(400).send({ error: '请输入用户名和密码' })
    }
    const user = getUserByUsername(username)
    // 统一「用户名或密码错误」，不暴露用户是否存在
    if (!user || !verifyPassword(password, user.password_hash)) {
      recordFail(ip)
      return reply.status(401).send({ error: '用户名或密码错误' })
    }
    setSessionCookie(reply, signSession(user))
    return reply.send({ username: user.username, admin: !!user.is_admin })
  })

  app.post('/api/logout', async (_req, reply) => {
    clearSessionCookie(reply)
    return reply.send({ ok: true })
  })

  app.get('/api/me', async (req, reply) => {
    const s = getSession(req)
    if (!s) return reply.status(401).send({ error: '未登录' })
    return reply.send({ username: s.username, admin: s.admin })
  })

  /** 注册页倒计时用：只暴露该码是否可用与剩余秒数（码空间 32^12，枚举不可行）。 */
  app.get<{ Querystring: { code?: string } }>('/api/code-status', async (req, reply) => {
    const code = req.query.code
    if (!code) return reply.status(400).send({ error: '缺少 code' })
    const row = getCode(code)
    if (!row) return reply.send({ valid: false, reason: 'notfound' })
    if (row.used_at) return reply.send({ valid: false, reason: 'used' })
    if (row.expires_at <= Date.now()) return reply.send({ valid: false, reason: 'expired' })
    return reply.send({ valid: true, remaining_sec: Math.floor((row.expires_at - Date.now()) / 1000) })
  })
}

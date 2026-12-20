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
import { getUserByUsername, createUser, getCode, claimCode } from '../db.js'

const USERNAME_RE = /^[\w一-龥-]{3,24}$/
export const CODE_TTL_MS = 10 * 60 * 1000

interface RegisterBody {
  username?: string
  password?: string
  code?: string
}

export async function authRoutes(app: FastifyInstance): Promise<void> {
  app.post<{ Body: RegisterBody }>('/api/register', async (req, reply) => {
    const { username, password, code } = req.body || {}
    if (!username || !USERNAME_RE.test(username)) {
      return reply.status(400).send({ error: '用户名需 3-24 位，可用中英文、数字、下划线、连字符' })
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
    // 原子占码：并发下同一码只有一次 changes===1
    if (!claimCode(code, username)) {
      return reply.status(400).send({ error: '注册码刚被使用或已过期' })
    }
    const user = createUser(username, hashPassword(password))
    setSessionCookie(reply, signSession(user))
    return reply.status(201).send({ username: user.username, admin: !!user.is_admin })
  })

  app.post<{ Body: { username?: string; password?: string } }>('/api/login', async (req, reply) => {
    const { username, password } = req.body || {}
    if (!username || !password) {
      return reply.status(400).send({ error: '请输入用户名和密码' })
    }
    const user = getUserByUsername(username)
    // 统一「用户名或密码错误」，不暴露用户是否存在
    if (!user || !verifyPassword(password, user.password_hash)) {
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

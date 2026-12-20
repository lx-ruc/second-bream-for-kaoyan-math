/**
 * 鉴权：scrypt 密码哈希（node:crypto，零额外依赖）+ JWT 会话（HttpOnly Cookie）。
 * 守卫分两类：API 用 requireAuth/requireAdmin（401/403 JSON），页面在路由里自己 302。
 */
import crypto from 'node:crypto'
import jwt from 'jsonwebtoken'
import type { FastifyReply, FastifyRequest } from 'fastify'

const envSecret = process.env.JWT_SECRET
if (!envSecret) {
  throw new Error(
    'JWT_SECRET environment variable is required. Set a strong random value in server/.env (see .env.example).',
  )
}
const JWT_SECRET: string = envSecret
// 永久登录：令牌有效期 10 年（> 设备寿命），除非用户主动退出/换浏览器/清 Cookie。
// 注意：JWT 无服务端状态，改 JWT_SECRET 会把所有人踢下线。
const JWT_EXPIRES_IN = '3650d'
export const COOKIE_NAME = 'fsess'
const COOKIE_MAX_AGE = 10 * 365 * 24 * 3600

/* ---------------- scrypt ---------------- */

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16)
  const hash = crypto.scryptSync(password, salt, 64, { N: 16384, r: 8, p: 1 })
  return salt.toString('hex') + ':' + hash.toString('hex')
}

export function verifyPassword(password: string, stored: string): boolean {
  const [saltHex, hashHex] = stored.split(':')
  if (!saltHex || !hashHex) return false
  const salt = Buffer.from(saltHex, 'hex')
  const expect = Buffer.from(hashHex, 'hex')
  const got = crypto.scryptSync(password, salt, expect.length, { N: 16384, r: 8, p: 1 })
  return crypto.timingSafeEqual(got, expect)
}

/* ---------------- 会话 ---------------- */

export interface Session {
  uid: number
  username: string
  admin: boolean
}

export function signSession(user: { id: number; username: string; is_admin: number | boolean }): string {
  return jwt.sign(
    { uid: user.id, username: user.username, admin: !!user.is_admin },
    JWT_SECRET,
    { expiresIn: JWT_EXPIRES_IN },
  )
}

function parseCookies(header: string | undefined): Record<string, string> {
  const out: Record<string, string> = {}
  if (!header) return out
  for (const pair of header.split(';')) {
    const i = pair.indexOf('=')
    if (i > 0) out[pair.slice(0, i).trim()] = pair.slice(i + 1).trim()
  }
  return out
}

export function getSession(req: FastifyRequest): Session | null {
  const token = parseCookies(req.headers.cookie)[COOKIE_NAME]
  if (!token) return null
  try {
    const payload = jwt.verify(token, JWT_SECRET) as Partial<Session>
    if (typeof payload.uid !== 'number' || typeof payload.username !== 'string') return null
    return { uid: payload.uid, username: payload.username, admin: payload.admin === true }
  } catch {
    return null
  }
}

export function setSessionCookie(reply: FastifyReply, token: string): void {
  reply.header(
    'set-cookie',
    `${COOKIE_NAME}=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${COOKIE_MAX_AGE}`,
  )
}

export function clearSessionCookie(reply: FastifyReply): void {
  reply.header('set-cookie', `${COOKIE_NAME}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`)
}

/* ---------------- 守卫 ---------------- */

/** API 守卫：无会话 401。通过后 req.user 可用。 */
export function requireAuth(req: FastifyRequest, reply: FastifyReply, done: () => void): void {
  const s = getSession(req)
  if (!s) {
    reply.status(401).send({ error: '请先登录' })
    return
  }
  ;(req as FastifyRequest & { user: Session }).user = s
  done()
}

/** 管理守卫：非管理员 403。必须排在 requireAuth 之后。 */
export function requireAdmin(req: FastifyRequest, reply: FastifyReply, done: () => void): void {
  const s = (req as FastifyRequest & { user?: Session }).user
  if (!s || !s.admin) {
    reply.status(403).send({ error: '仅管理员可用' })
    return
  }
  done()
}

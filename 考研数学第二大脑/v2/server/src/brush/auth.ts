/**
 * 刷题网页版会话：独立 Cookie（bsess，Path=/brush）+ HMAC 派生的专用签名密钥。
 *
 * 用户名/密码规则与 scrypt 哈希直接复用公式背诵的 auth.ts（同一套校验口径），
 * 但令牌签名密钥由 JWT_SECRET 派生，公式的 fsess 令牌无法通过刷题的校验，反之亦然。
 */
import crypto from 'node:crypto'
import jwt from 'jsonwebtoken'
import type { FastifyReply, FastifyRequest } from 'fastify'
import { normalizeUsername, usernameError, passwordError, hashPassword, verifyPassword } from '../auth.js'

export { normalizeUsername, usernameError, passwordError, hashPassword, verifyPassword }

const envSecret = process.env.JWT_SECRET
if (!envSecret) {
  throw new Error(
    'JWT_SECRET environment variable is required. Set a strong random value in server/.env (see .env.example).',
  )
}
const BRUSH_TOKEN_KEY = crypto.createHmac('sha256', envSecret).update('riemann-brush-session-v1').digest('hex')

export const BRUSH_COOKIE = 'bsess'
export const BRUSH_BASE = '/brush'
const COOKIE_PATH = BRUSH_BASE
const COOKIE_MAX_AGE = 10 * 365 * 24 * 3600
const JWT_EXPIRES_IN = '3650d'

export interface BrushSession {
  uid: number
  username: string
}

export function signBrushSession(user: { id: number; username: string }): string {
  return jwt.sign({ scope: 'brush', uid: user.id, username: user.username }, BRUSH_TOKEN_KEY, {
    expiresIn: JWT_EXPIRES_IN,
  })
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

export function getBrushSession(req: FastifyRequest): BrushSession | null {
  const token = parseCookies(req.headers.cookie)[BRUSH_COOKIE]
  if (!token) return null
  try {
    const payload = jwt.verify(token, BRUSH_TOKEN_KEY) as Partial<BrushSession> & { scope?: string }
    if (payload.scope !== 'brush') return null
    if (typeof payload.uid !== 'number' || typeof payload.username !== 'string') return null
    return { uid: payload.uid, username: payload.username }
  } catch {
    return null
  }
}

export function setBrushSessionCookie(reply: FastifyReply, token: string): void {
  reply.header(
    'set-cookie',
    `${BRUSH_COOKIE}=${token}; Path=${COOKIE_PATH}; HttpOnly; SameSite=Lax; Max-Age=${COOKIE_MAX_AGE}`,
  )
}

export function clearBrushSessionCookie(reply: FastifyReply): void {
  reply.header('set-cookie', `${BRUSH_COOKIE}=; Path=${COOKIE_PATH}; HttpOnly; SameSite=Lax; Max-Age=0`)
}

/** 页面用的显示名 Cookie（非 HttpOnly，只做本地存储命名空间与展示），登出时一并清掉。 */
export function clearBrushDisplayNameCookie(reply: FastifyReply): void {
  reply.header('set-cookie', `buser=; Path=${COOKIE_PATH}; SameSite=Lax; Max-Age=0`)
}

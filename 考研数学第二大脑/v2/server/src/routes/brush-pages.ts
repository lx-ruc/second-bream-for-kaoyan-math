/**
 * 刷题网页版页面（注册前缀 /brush）：
 *   GET /brush/            登录页
 *   GET /brush/redeem      持久自动发货链接：每次点击分一个一次性激活码；带 code 时是激活落地页
 *   GET /brush/app         登录墙：有刷题会话才吐出单文件刷题网页
 *   GET /brush/admin       管理员自动发货页（沿用公式背诵的管理员登录态）
 */
import { readFileSync, existsSync } from 'node:fs'
import crypto from 'node:crypto'
import path from 'node:path'
import type { FastifyInstance, FastifyReply } from 'fastify'
import { getBrushSession } from '../brush/auth.js'
import { allocateBrushRedeemCode, findReservedBrushRedeemCode } from '../brush/db.js'
import { clientIp, createRateLimiter, readCookie } from '../net.js'

/** 持久自动发货链接每次点击分给买家的激活码预留时长：30 分钟（未注册自动释放）。 */
const REDEEM_RESERVE_MS = 30 * 60 * 1000
/** 同一设备靠 Cookie 复用已预留的码，刷新不会多占库存。 */
const RESERVE_COOKIE = 'bres'
/** 每个 IP 10 分钟内最多新分配 6 个码，防止单 IP 刷光库存。 */
const allocLimiter = createRateLimiter(6, 10 * 60 * 1000)

/** 单文件刷题网页的位置：优先环境变量，其次部署目录 ../dist，再退回仓库内 riemann-web/dist。 */
const APP_HTML_CANDIDATES = [
  process.env.BRUSH_HTML,
  path.resolve(process.cwd(), '..', 'dist', '黎曼考研刷题.html'),
  path.resolve(process.cwd(), '..', '..', 'riemann-web', 'dist', '黎曼考研刷题.html'),
].filter((p): p is string => typeof p === 'string' && p.length > 0)

function readPage(name: string): string {
  return readFileSync(path.resolve(process.cwd(), 'public', 'brush', name), 'utf-8')
}

function readAppHtml(): string | null {
  const found = APP_HTML_CANDIDATES.find((p) => existsSync(p))
  return found ? readFileSync(found, 'utf-8') : null
}

function noStore(reply: FastifyReply): void {
  reply.header('Cache-Control', 'no-store')
}

export async function brushPageRoutes(app: FastifyInstance): Promise<void> {
  app.get('/', async (_req, reply) => {
    noStore(reply)
    reply.type('text/html; charset=utf-8').send(readPage('login.html'))
  })

  app.get('/admin', async (_req, reply) => {
    noStore(reply)
    reply.type('text/html; charset=utf-8').send(readPage('admin.html'))
  })

  /**
   * 持久自动发货链接：每次点击从库存随机分一个一次性激活码，302 到 /brush/redeem?code=XXX。
   * 同一设备（Cookie 预留令牌）重复点击返回同一个码；单 IP 限流；库存空了/被限流 302 到提示页。
   */
  app.get<{ Querystring: { code?: string; stock?: string } }>('/redeem', async (req, reply) => {
    const hasCode = typeof req.query.code === 'string' && req.query.code.trim().length > 0
    if (!hasCode && req.query.stock !== 'empty' && req.query.stock !== 'busy') {
      noStore(reply)
      const token = readCookie(req.headers.cookie, RESERVE_COOKIE)
      if (token && /^[a-f0-9]{16}$/.test(token)) {
        const existing = findReservedBrushRedeemCode(token)
        if (existing) return reply.redirect(`/brush/redeem?code=${existing}`)
      }
      if (!allocLimiter.allow(clientIp(req))) {
        return reply.redirect('/brush/redeem?stock=busy')
      }
      const newToken = crypto.randomBytes(8).toString('hex')
      const code = allocateBrushRedeemCode(REDEEM_RESERVE_MS, newToken)
      if (!code) return reply.redirect('/brush/redeem?stock=empty')
      reply.header(
        'set-cookie',
        `${RESERVE_COOKIE}=${newToken}; Path=/brush/redeem; HttpOnly; SameSite=Lax; Max-Age=${REDEEM_RESERVE_MS / 1000}`,
      )
      return reply.redirect(`/brush/redeem?code=${code}`)
    }
    noStore(reply)
    reply.type('text/html; charset=utf-8').send(readPage('redeem.html'))
  })

  // 刷题网页：登录墙。无刷题会话 302 回刷题登录页。
  app.get('/app', async (req, reply) => {
    const s = getBrushSession(req)
    if (!s) return reply.redirect('/brush/')
    const html = readAppHtml()
    noStore(reply)
    if (!html) {
      req.log.error({ candidates: APP_HTML_CANDIDATES }, 'brush app html missing')
      return reply
        .status(503)
        .type('text/html; charset=utf-8')
        .send('<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><p style="font:16px/1.6 sans-serif;padding:32px">刷题页面正在更新，请稍后刷新重试。</p>')
    }
    return reply.type('text/html; charset=utf-8').send(html)
  })
}

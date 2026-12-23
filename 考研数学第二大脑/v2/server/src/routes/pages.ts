/**
 * 页面路由：登录页、注册页、管理页、鉴权后的公式背诵工具。
 * 静态文件按 process.cwd()（server/ 目录）解析，tsx 与 tsc 产物行为一致。
 */
import { readFileSync } from 'node:fs'
import crypto from 'node:crypto'
import path from 'node:path'
import type { FastifyInstance } from 'fastify'
import { getSession } from '../auth.js'
import { allocateRedeemCode, findReservedRedeemCode } from '../db.js'
import { clientIp, createRateLimiter, readCookie } from '../net.js'

/** 持久自动发货链接每次点击分给买家的激活码预留时长：30 分钟（未注册自动释放）。 */
const REDEEM_RESERVE_MS = 30 * 60 * 1000
/** 同一设备靠 Cookie 复用已预留的码，刷新不会多占库存。 */
const RESERVE_COOKIE = 'rres'
/** 每个 IP 10 分钟内最多新分配 6 个码，防止单 IP 刷光库存。 */
const allocLimiter = createRateLimiter(6, 10 * 60 * 1000)

function page(name: string): string {
  return readFileSync(path.resolve(process.cwd(), 'public', name), 'utf-8')
}

function noStore(reply: import('fastify').FastifyReply): void {
  reply.header('Cache-Control', 'no-store')
}

export async function pageRoutes(app: FastifyInstance): Promise<void> {
  app.get('/', async (_req, reply) => {
    reply.type('text/html; charset=utf-8').send(page('login.html'))
  })

  app.get('/register', async (_req, reply) => {
    reply.type('text/html; charset=utf-8').send(page('register.html'))
  })

  app.get('/admin', async (_req, reply) => {
    reply.type('text/html; charset=utf-8').send(page('admin.html'))
  })

  /**
   * 持久自动发货链接：每次点击从库存随机分一个一次性激活码，302 到 /redeem?code=XXX。
   * - 同一设备（Cookie 预留令牌）重复点击返回同一个码，不重复消耗库存；
   * - 单 IP 限流，防止刷光库存；库存空了/被限流 302 到对应提示页。
   * 直接带 code 的链接（/redeem?code=XXX）照常打开落地页。
   */
  app.get<{ Querystring: { code?: string; stock?: string } }>('/redeem', async (req, reply) => {
    const hasCode = typeof req.query.code === 'string' && req.query.code.trim().length > 0
    if (!hasCode && req.query.stock !== 'empty' && req.query.stock !== 'busy') {
      noStore(reply)
      const token = readCookie(req.headers.cookie, RESERVE_COOKIE)
      if (token && /^[a-f0-9]{16}$/.test(token)) {
        const existing = findReservedRedeemCode(token)
        if (existing) return reply.redirect(`/redeem?code=${existing}`)
      }
      if (!allocLimiter.allow(clientIp(req))) {
        return reply.redirect('/redeem?stock=busy')
      }
      const newToken = crypto.randomBytes(8).toString('hex')
      const code = allocateRedeemCode(REDEEM_RESERVE_MS, newToken)
      if (!code) return reply.redirect('/redeem?stock=empty')
      reply.header(
        'set-cookie',
        `${RESERVE_COOKIE}=${newToken}; Path=/redeem; HttpOnly; SameSite=Lax; Max-Age=${REDEEM_RESERVE_MS / 1000}`,
      )
      return reply.redirect(`/redeem?code=${code}`)
    }
    noStore(reply)
    reply.type('text/html; charset=utf-8').send(page('redeem.html'))
  })

  app.get('/healthz', async () => ({ ok: true }))

  // 公式背诵工具：登录墙。无会话 302 回登录页。
  app.get('/app', async (req, reply) => {
    const s = getSession(req)
    if (!s) return reply.redirect('/')
    const html = readFileSync(path.resolve(process.cwd(), '..', 'dist', '公式背诵.html'))
    reply.type('text/html; charset=utf-8').send(html)
  })
}

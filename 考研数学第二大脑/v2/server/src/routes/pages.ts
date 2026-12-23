/**
 * 页面路由：登录页、注册页、管理页、鉴权后的公式背诵工具。
 * 静态文件按 process.cwd()（server/ 目录）解析，tsx 与 tsc 产物行为一致。
 */
import { readFileSync } from 'node:fs'
import path from 'node:path'
import type { FastifyInstance } from 'fastify'
import { getSession } from '../auth.js'
import { allocateRedeemCode } from '../db.js'

/** 持久自动发货链接每次点击分给买家的激活码预留时长：30 分钟（未注册自动释放）。 */
const REDEEM_RESERVE_MS = 30 * 60 * 1000

function page(name: string): string {
  return readFileSync(path.resolve(process.cwd(), 'public', name), 'utf-8')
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
   * 直接带 code 的链接（/redeem?code=XXX）照常打开落地页；库存空了 302 到缺货页。
   */
  app.get<{ Querystring: { code?: string; stock?: string } }>('/redeem', async (req, reply) => {
    const hasCode = typeof req.query.code === 'string' && req.query.code.trim().length > 0
    if (!hasCode) {
      // stock=empty 是缺货提示页，直接出页面，不再回分配（避免死循环）
      if (req.query.stock !== 'empty') {
        const code = allocateRedeemCode(REDEEM_RESERVE_MS)
        // 持久链接每次点击都要重新分配，禁止浏览器/中间代理缓存 302
        reply.header('Cache-Control', 'no-store')
        return reply.redirect(code ? `/redeem?code=${code}` : '/redeem?stock=empty')
      }
    }
    reply.header('Cache-Control', 'no-store')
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

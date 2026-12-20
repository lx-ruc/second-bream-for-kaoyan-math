/**
 * 页面路由：登录页、注册页、管理页、鉴权后的公式背诵工具。
 * 静态文件按 process.cwd()（server/ 目录）解析，tsx 与 tsc 产物行为一致。
 */
import { readFileSync } from 'node:fs'
import path from 'node:path'
import type { FastifyInstance } from 'fastify'
import { getSession } from '../auth.js'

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

  app.get('/healthz', async () => ({ ok: true }))

  // 公式背诵工具：登录墙。无会话 302 回登录页。
  app.get('/app', async (req, reply) => {
    const s = getSession(req)
    if (!s) return reply.redirect('/')
    const html = readFileSync(path.resolve(process.cwd(), '..', 'dist', '公式背诵.html'))
    reply.type('text/html; charset=utf-8').send(html)
  })
}

/**
 * 公式背诵小工具 · 登录版服务。
 * 首启动：用户表为空且有 ADMIN_USERNAME/ADMIN_PASSWORD 时自动创建管理员。
 */
import 'dotenv/config'
import Fastify, { type FastifyError } from 'fastify'
import { countUsers, createUser } from './db.js'
import { hashPassword } from './auth.js'
import { authRoutes } from './routes/auth.js'
import { adminRoutes } from './routes/admin.js'
import { redeemRoutes } from './routes/redeem.js'
import { pageRoutes } from './routes/pages.js'
import { brushApiRoutes } from './routes/brush-api.js'
import { brushPageRoutes } from './routes/brush-pages.js'

const app = Fastify({ logger: true })

// 兜底：路由/钩子之外抛出的异常不崩进程（镜像 health_work）
process.on('uncaughtException', (err) => app.log.error({ err }, 'uncaughtException'))
process.on('unhandledRejection', (reason) => app.log.error({ reason }, 'unhandledRejection'))

// 全局错误处理：5xx 对外只给通用提示，不泄露堆栈
app.setErrorHandler((err: FastifyError, request, reply) => {
  const statusCode = err.statusCode && err.statusCode >= 400 && err.statusCode < 500 ? err.statusCode : 500
  request.log.error({ err }, 'request error')
  if (statusCode >= 500) return reply.status(statusCode).send({ error: '内部服务器错误' })
  return reply.status(statusCode).send({ error: err.message })
})

app.setNotFoundHandler((_request, reply) => {
  reply.status(404).send({ error: 'not found' })
})

await app.register(authRoutes)
await app.register(adminRoutes)
await app.register(redeemRoutes)
await app.register(pageRoutes)
// 刷题网页版：挂在 /brush 前缀下，独立数据库与 Cookie，与公式背诵互不影响
await app.register(brushApiRoutes, { prefix: '/brush' })
await app.register(brushPageRoutes, { prefix: '/brush' })

// 管理员 bootstrap：只在建库第一次（用户表为空）时生效
if (countUsers() === 0) {
  const adminUser = process.env.ADMIN_USERNAME
  const adminPass = process.env.ADMIN_PASSWORD
  if (adminUser && adminPass) {
    createUser(adminUser, hashPassword(adminPass), true)
    app.log.warn(`已创建管理员账号「${adminUser}」，密码见 server/.env（登录后请尽快在库中轮换）`)
  } else {
    app.log.warn('用户表为空且未配置 ADMIN_USERNAME/ADMIN_PASSWORD，服务将以无账号状态启动')
  }
}

const port = Number(process.env.PORT || 8787)
const host = process.env.HOST || '127.0.0.1'
await app.listen({ port, host })

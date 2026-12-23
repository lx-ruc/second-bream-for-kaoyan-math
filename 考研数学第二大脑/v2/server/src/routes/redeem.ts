/**
 * 自动发货：激活码落地页 API（/api/redeem-status、/api/redeem）
 * 与管理员激活码管理（GET/POST /api/admin/redeem-codes）。
 *
 * 激活码两种用法：
 *   - 一单一码：max_uses=1，每个订单发一个链接，用后即失效；
 *   - 一链通用：max_uses=0，平台“自动发货内容”填同一个固定链接，每位买家都能注册。
 * 买家打开 /redeem?code=XXX → 设置用户名+密码 → 占码与建用户同事务 → 自动登录进 /app。
 */
import type { FastifyInstance } from 'fastify'
import {
  normalizeUsername,
  usernameError,
  passwordError,
  hashPassword,
  signSession,
  setSessionCookie,
  requireAuth,
  requireAdmin,
} from '../auth.js'
import {
  db,
  getUserByUsername,
  createUser,
  getRedeemCode,
  listRedeemCodes,
  insertRedeemCode,
  claimRedeemCode,
  type RedeemRow,
} from '../db.js'
import { newCode, normalizeCode } from '../codes.js'
import { clientIp, createRateLimiter } from '../net.js'

const MAX_BATCH = 200
const MAX_MAX_USES = 1_000_000
const MAX_NOTE_LEN = 100
const MAX_TTL_DAYS = 3650

/** 匿名接口限流：状态查询 120 次/分钟/IP；开通 20 次/10 分钟/IP（防撞码与刷接口）。 */
const statusLimiter = createRateLimiter(120, 60 * 1000)
const redeemLimiter = createRateLimiter(20, 10 * 60 * 1000)

type RedeemState =
  | { status: 'notfound' }
  | { status: 'expired' }
  | { status: 'exhausted' }
  | { status: 'valid'; unlimited: boolean; remaining: number | null }

function redeemState(row: RedeemRow | undefined, now = Date.now()): RedeemState {
  if (!row) return { status: 'notfound' }
  if (row.expires_at !== null && row.expires_at <= now) return { status: 'expired' }
  if (row.max_uses > 0 && row.used_count >= row.max_uses) return { status: 'exhausted' }
  if (row.max_uses === 0) return { status: 'valid', unlimited: true, remaining: null }
  return { status: 'valid', unlimited: false, remaining: row.max_uses - row.used_count }
}

/** 占一次激活次数 + 建用户同事务：建用户失败（撞名）回滚，不烧码。 */
const redeemTx = db.transaction((code: string, username: string, passwordHash: string) => {
  if (!claimRedeemCode(code, username)) return null
  return createUser(username, passwordHash)
})

function parseOptionalInt(v: unknown, min: number, max: number, label: string):
  | { ok: true; value: number | undefined }
  | { ok: false; error: string } {
  if (v === undefined || v === null || v === '') return { ok: true, value: undefined }
  const n = typeof v === 'number' ? v : Number(String(v).trim())
  if (!Number.isInteger(n) || n < min || n > max) {
    return { ok: false, error: `${label}需为 ${min}-${max} 的整数` }
  }
  return { ok: true, value: n }
}

interface RedeemBody {
  code?: string
  username?: string
  password?: string
}

interface CreateRedeemBody {
  count?: unknown
  max_uses?: unknown
  note?: unknown
  ttl_days?: unknown
}

export async function redeemRoutes(app: FastifyInstance): Promise<void> {
  /** 落地页状态查询：只暴露是否可用与剩余次数，不泄露备注/使用人。 */
  app.get<{ Querystring: { code?: string } }>('/api/redeem-status', async (req, reply) => {
    if (!statusLimiter.allow(clientIp(req))) {
      return reply.status(429).send({ error: '请求过于频繁，请稍后再试' })
    }
    const code = normalizeCode(req.query.code)
    if (!code) return reply.status(400).send({ error: '缺少 code' })
    const state = redeemState(getRedeemCode(code))
    if (state.status !== 'valid') return reply.send({ valid: false, reason: state.status })
    return reply.send({ valid: true, unlimited: state.unlimited, remaining_uses: state.remaining })
  })

  /** 激活码开通账号：校验通过后占次 + 建用户 + 写会话 Cookie。 */
  app.post<{ Body: RedeemBody }>('/api/redeem', async (req, reply) => {
    if (!redeemLimiter.allow(clientIp(req))) {
      return reply.status(429).send({ error: '尝试过于频繁，请稍后再试' })
    }
    const code = normalizeCode(req.body?.code)
    const username = normalizeUsername(String(req.body?.username || ''))
    const password = req.body?.password
    const uErr = usernameError(username)
    if (uErr) return reply.status(400).send({ error: uErr })
    const pErr = passwordError(password)
    if (pErr || typeof password !== 'string') {
      return reply.status(400).send({ error: pErr || '密码需 6-72 位' })
    }
    if (!code) return reply.status(400).send({ error: '请填写激活码' })
    // 先验激活码，再报用户名是否被占：没有有效激活码的人无法探测用户名存在性
    const state = redeemState(getRedeemCode(code))
    if (state.status === 'notfound') {
      return reply.status(400).send({ error: '激活码不存在，请确认链接是否完整或联系卖家' })
    }
    if (state.status === 'expired') {
      return reply.status(400).send({ error: '激活码已过期，请联系卖家' })
    }
    if (state.status === 'exhausted') {
      return reply.status(400).send({ error: '激活码已被使用，请联系卖家' })
    }
    if (getUserByUsername(username)) {
      return reply.status(409).send({ error: '用户名已被占用，请换一个' })
    }
    const user = redeemTx(code, username, hashPassword(password))
    if (!user) {
      return reply.status(400).send({ error: '激活码刚被用掉，请联系卖家' })
    }
    setSessionCookie(reply, signSession(user))
    return reply.status(201).send({ username: user.username, admin: !!user.is_admin })
  })

  /** 管理员生成激活码：默认一单一码（max_uses=1）；max_uses=0 为通用链接（只能单个生成）。 */
  app.post<{ Body: CreateRedeemBody }>(
    '/api/admin/redeem-codes',
    { preHandler: [requireAuth, requireAdmin] },
    async (req, reply) => {
      const body = req.body || {}
      const countR = parseOptionalInt(body.count, 1, MAX_BATCH, '数量')
      if (!countR.ok) return reply.status(400).send({ error: countR.error })
      const count = countR.value ?? 1
      const maxR = parseOptionalInt(body.max_uses, 0, MAX_MAX_USES, '可用次数')
      if (!maxR.ok) return reply.status(400).send({ error: maxR.error })
      const maxUses = maxR.value ?? 1
      const ttlR = parseOptionalInt(body.ttl_days, 1, MAX_TTL_DAYS, '有效天数')
      if (!ttlR.ok) return reply.status(400).send({ error: ttlR.error })
      if (maxUses === 0 && count > 1) {
        return reply.status(400).send({ error: '不限次数的通用码一次只需生成 1 个' })
      }
      let note: string | null = null
      if (body.note !== undefined && body.note !== null) {
        if (typeof body.note !== 'string') return reply.status(400).send({ error: '备注需为文本' })
        const trimmed = body.note.trim()
        if (trimmed.length > MAX_NOTE_LEN) {
          return reply.status(400).send({ error: `备注不超过 ${MAX_NOTE_LEN} 个字` })
        }
        note = trimmed || null
      }
      const expiresAt = ttlR.value ? Date.now() + ttlR.value * 86_400_000 : null
      const origin = `${req.protocol}://${req.headers.host}`
      const created: Array<{ code: string; url: string; max_uses: number; expires_at: number | null; note: string | null }> = []
      for (let n = 0; n < count; n++) {
        let done = false
        for (let attempt = 0; attempt < 5 && !done; attempt++) {
          const code = newCode()
          try {
            insertRedeemCode(code, expiresAt, maxUses, note)
            created.push({ code, url: `${origin}/redeem?code=${code}`, max_uses: maxUses, expires_at: expiresAt, note })
            done = true
          } catch (e) {
            if (attempt === 4) throw e
          }
        }
      }
      return reply.status(201).send({ codes: created })
    },
  )

  /** 管理员激活码列表（带状态与使用记录）。 */
  app.get(
    '/api/admin/redeem-codes',
    { preHandler: [requireAuth, requireAdmin] },
    async (_req, reply) => {
      const now = Date.now()
      const rows = listRedeemCodes().map((r) => {
        const state = redeemState(r, now)
        return {
          code: r.code,
          created_at: r.created_at,
          expires_at: r.expires_at,
          max_uses: r.max_uses,
          used_count: r.used_count,
          last_used_at: r.last_used_at,
          last_used_by: r.last_used_by,
          note: r.note,
          status: state.status === 'valid' ? 'valid' : state.status,
        }
      })
      return reply.send({ codes: rows })
    },
  )
}

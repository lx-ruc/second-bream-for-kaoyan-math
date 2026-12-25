/**
 * 刷题网页版 API（注册前缀 /brush）：
 *   POST /brush/api/login|logout      登录 / 登出（bsess Cookie）
 *   GET  /brush/api/me                当前登录用户
 *   GET  /brush/api/redeem-status     激活码状态（落地页展示用）
 *   POST /brush/api/redeem            凭一次性激活码开通账号（占码 + 建用户同事务）
 *   GET/POST /brush/api/admin/redeem-codes  管理员补货 / 激活码库存
 *
 * 管理员沿用公式背诵的管理员账号（fsess + is_admin），刷题买家各自独立存在于 brush_users。
 */
import type { FastifyInstance } from 'fastify'
import { requireAuth, requireAdmin } from '../auth.js'
import { newCode, normalizeCode } from '../codes.js'
import { clientIp, createRateLimiter } from '../net.js'
import {
  normalizeUsername,
  usernameError,
  passwordError,
  hashPassword,
  verifyPassword,
  signBrushSession,
  setBrushSessionCookie,
  clearBrushSessionCookie,
  clearBrushDisplayNameCookie,
  getBrushSession,
} from '../brush/auth.js'
import {
  brushDb,
  getBrushUserByUsername,
  createBrushUser,
  getBrushRedeemCode,
  listBrushRedeemCodes,
  insertBrushRedeemCode,
  claimBrushRedeemCode,
  type BrushRedeemRow,
} from '../brush/db.js'

const MAX_BATCH = 200
const MAX_MAX_USES = 1_000_000
const MAX_NOTE_LEN = 100
const MAX_TTL_DAYS = 3650

/** 刷题库里不允许注册成管理员同名（管理员身份永远只来自公式背诵的 fsess 会话）。 */
const RESERVED_USERNAMES = new Set(
  ['admin', String(process.env.ADMIN_USERNAME || '').trim().toLowerCase()].filter(Boolean),
)

/** 匿名/登录接口限流（按 IP，内存滑窗）：防撞码、防刷库存、防爆破解密。 */
const statusLimiter = createRateLimiter(120, 60 * 1000)
const redeemLimiter = createRateLimiter(20, 10 * 60 * 1000)
const loginLimiter = createRateLimiter(12, 10 * 60 * 1000)

type RedeemState =
  | { status: 'notfound' }
  | { status: 'expired' }
  | { status: 'exhausted' }
  | { status: 'valid'; unlimited: boolean; remaining: number | null }

function redeemState(row: BrushRedeemRow | undefined, now = Date.now()): RedeemState {
  if (!row) return { status: 'notfound' }
  if (row.expires_at !== null && row.expires_at <= now) return { status: 'expired' }
  if (row.max_uses > 0 && row.used_count >= row.max_uses) return { status: 'exhausted' }
  if (row.max_uses === 0) return { status: 'valid', unlimited: true, remaining: null }
  return { status: 'valid', unlimited: false, remaining: row.max_uses - row.used_count }
}

/** 占一次激活次数 + 建用户同事务：建用户失败回滚，不烧码。 */
const redeemTx = brushDb.transaction((code: string, username: string, passwordHash: string) => {
  if (!claimBrushRedeemCode(code, username)) return null
  return createBrushUser(username, passwordHash)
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

export async function brushApiRoutes(app: FastifyInstance): Promise<void> {
  /* ---------------- 登录 / 会话 ---------------- */

  app.post<{ Body: { username?: string; password?: string } }>('/api/login', async (req, reply) => {
    if (!loginLimiter.allow(clientIp(req))) {
      return reply.status(429).send({ error: '尝试过于频繁，请 10 分钟后再试' })
    }
    const username = normalizeUsername(String(req.body?.username || ''))
    const password = req.body?.password
    if (!username || typeof password !== 'string' || !password) {
      return reply.status(400).send({ error: '请输入用户名和密码' })
    }
    const user = getBrushUserByUsername(username)
    // 统一「用户名或密码错误」，不暴露用户是否存在
    if (!user || !verifyPassword(password, user.password_hash)) {
      return reply.status(401).send({ error: '用户名或密码错误' })
    }
    setBrushSessionCookie(reply, signBrushSession(user))
    return reply.send({ username: user.username })
  })

  app.post('/api/logout', async (_req, reply) => {
    clearBrushSessionCookie(reply)
    clearBrushDisplayNameCookie(reply)
    return reply.send({ ok: true })
  })

  app.get('/api/me', async (req, reply) => {
    const s = getBrushSession(req)
    if (!s) return reply.status(401).send({ error: '未登录' })
    return reply.send({ username: s.username })
  })

  /* ---------------- 一次性激活码 ---------------- */

  /** 落地页状态查询：只暴露是否可用与剩余次数，不泄露备注/使用人。 */
  app.get<{ Querystring: { code?: string } }>('/api/redeem-status', async (req, reply) => {
    if (!statusLimiter.allow(clientIp(req))) {
      return reply.status(429).send({ error: '请求过于频繁，请稍后再试' })
    }
    const code = normalizeCode(req.query.code)
    if (!code) return reply.status(400).send({ error: '缺少 code' })
    const state = redeemState(getBrushRedeemCode(code))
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
    const state = redeemState(getBrushRedeemCode(code))
    if (state.status === 'notfound') {
      return reply.status(400).send({ error: '激活码不存在，请确认链接是否完整或联系卖家' })
    }
    if (state.status === 'expired') {
      return reply.status(400).send({ error: '激活码已过期，请联系卖家' })
    }
    if (state.status === 'exhausted') {
      return reply.status(400).send({ error: '激活码已被使用，请联系卖家' })
    }
    if (getBrushUserByUsername(username) || RESERVED_USERNAMES.has(username.toLowerCase())) {
      return reply.status(409).send({ error: '用户名已被占用，请换一个' })
    }
    const user = redeemTx(code, username, hashPassword(password))
    if (!user) {
      return reply.status(400).send({ error: '激活码刚被用掉，请联系卖家' })
    }
    setBrushSessionCookie(reply, signBrushSession(user))
    return reply.status(201).send({ username: user.username })
  })

  /* ---------------- 管理员：自动发货库存 ---------------- */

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
            insertBrushRedeemCode(code, expiresAt, maxUses, note)
            created.push({
              code,
              url: `${origin}/brush/redeem?code=${code}`,
              max_uses: maxUses,
              expires_at: expiresAt,
              note,
            })
            done = true
          } catch (e) {
            if (attempt === 4) throw e
          }
        }
      }
      return reply.status(201).send({ codes: created })
    },
  )

  app.get(
    '/api/admin/redeem-codes',
    { preHandler: [requireAuth, requireAdmin] },
    async (_req, reply) => {
      const now = Date.now()
      const rows = listBrushRedeemCodes().map((r) => {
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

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
import crypto from 'node:crypto'
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import { requireAuth, requireAdmin } from '../auth.js'
import { newCode, normalizeCode } from '../codes.js'
import { clientIp, createRateLimiter, readCookie } from '../net.js'
import { renderQrPng } from '../brush/qr.js'
import {
  DEVICE_COOKIE,
  WECHAT_COOLDOWN_MS,
  TOKEN_RE,
  createVerifyTicket,
  getVerifyTicket,
  hashKey,
  issueCodeForTicket,
  getCodeBindingDevice,
  isCodeUsable,
  latestTicketForDevice,
  type IssueResult,
} from '../brush/verify.js'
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
  hasAvailableBrushRedeemCode,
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
/** 原页面轮询扫码结果的限流：每 IP 每分钟 120 次（正常 1.5~2 秒轮询一次）。 */
const verifyStatusLimiter = createRateLimiter(120, 60 * 1000)
/** 每个 IP 10 分钟内最多新建 6 张扫码票据，防止单 IP 刷光库存。 */
const allocLimiter = createRateLimiter(6, 10 * 60 * 1000)
/** 领码浏览器设备 Cookie（bdev）时长：1 年。 */
const DEVICE_COOKIE_MAX_AGE = 365 * 24 * 3600

interface DeviceIdentity {
  raw: string
  hash: string
}

/** 读已有的设备 Cookie；没有或格式不对就新发一个（bdev，HttpOnly，Path=/brush）。 */
function ensureDevice(req: FastifyRequest, reply: FastifyReply): DeviceIdentity {
  const existing = readCookie(req.headers.cookie, DEVICE_COOKIE)
  if (existing && TOKEN_RE.test(existing)) return { raw: existing, hash: hashKey(existing) }
  const raw = crypto.randomBytes(16).toString('hex')
  reply.header(
    'set-cookie',
    `${DEVICE_COOKIE}=${raw}; Path=/brush; HttpOnly; SameSite=Lax; Max-Age=${DEVICE_COOKIE_MAX_AGE}`,
  )
  return { raw, hash: hashKey(raw) }
}

function readDevice(req: FastifyRequest): DeviceIdentity | null {
  const raw = readCookie(req.headers.cookie, DEVICE_COOKIE)
  if (!raw || !TOKEN_RE.test(raw)) return null
  return { raw, hash: hashKey(raw) }
}

function publicOrigin(req: FastifyRequest): string {
  const host = typeof req.headers.host === 'string' && req.headers.host ? req.headers.host : '127.0.0.1:8000'
  return `${req.protocol}://${host}`
}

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

  /* ---------------- 微信扫码验证：获得一次性激活码前的关卡 ---------------- */

  /**
   * 为当前浏览器建/复用一张扫码票据，返回二维码内容（/brush/verify?t=...）与内联 SVG。
   * 已领过码且码还能用 → 直接返回 issued + code，方便买家刷新后接着注册。
   */
  app.post('/api/verify-ticket', async (req, reply) => {
    reply.header('Cache-Control', 'no-store')
    const dev = ensureDevice(req, reply)
    const now = Date.now()
    const latest = latestTicketForDevice(dev.hash)
    if (latest) {
      if (latest.status === 'issued' && latest.issued_code) {
        if (isCodeUsable(getBrushRedeemCode(latest.issued_code), now)) {
          return reply.send({ status: 'issued', code: latest.issued_code })
        }
      } else if (latest.expires_at > now) {
        const verifyUrl = `${publicOrigin(req)}/brush/verify?t=${latest.token}`
        return reply.send({
          status: latest.status,
          token: latest.token,
          expires_at: latest.expires_at,
          ttl_ms: Math.max(0, latest.expires_at - now),
          verify_url: verifyUrl,
          qr_url: `/brush/api/verify-qr?t=${latest.token}`,
        })
      }
    }
    if (!hasAvailableBrushRedeemCode(now)) return reply.send({ status: 'stock_empty' })
    if (!allocLimiter.allow(clientIp(req))) {
      return reply.status(429).send({ status: 'busy', error: '点击过于频繁，请稍等几分钟后再试或联系卖家' })
    }
    const ticket = createVerifyTicket(dev.hash)
    const verifyUrl = `${publicOrigin(req)}/brush/verify?t=${ticket.token}`
    return reply.send({
      status: 'pending',
      token: ticket.token,
      expires_at: ticket.expires_at,
      ttl_ms: Math.max(0, ticket.expires_at - now),
      verify_url: verifyUrl,
      qr_url: `/brush/api/verify-qr?t=${ticket.token}`,
    })
  })

  /** 二维码 PNG 图片：手机端微信可长按图片「识别图中二维码」。 */
  app.get<{ Querystring: { t?: string } }>('/api/verify-qr', async (req, reply) => {
    const token = String(req.query.t || '').trim()
    if (!TOKEN_RE.test(token)) return reply.status(400).send({ error: '无效二维码' })
    const verifyUrl = `${publicOrigin(req)}/brush/verify?t=${token}`
    const png = await renderQrPng(verifyUrl)
    reply.header('Cache-Control', 'no-store')
    return reply.type('image/png').send(png)
  })

  /**
   * 原页面轮询：微信扫码通过后自动发码（绑定到本浏览器设备 Cookie）。
   * 一定要带 bdev Cookie，且票据属于这台设备；别的设备拿到 token 也领不到。
   */
  app.get<{ Querystring: { t?: string } }>('/api/verify-status', async (req, reply) => {
    reply.header('Cache-Control', 'no-store')
    if (!verifyStatusLimiter.allow(clientIp(req))) {
      return reply.status(429).send({ status: 'busy', error: '请求过于频繁，请稍后再试' })
    }
    const token = String(req.query.t || '').trim()
    if (!TOKEN_RE.test(token)) return reply.status(400).send({ status: 'notfound' })
    const dev = readDevice(req)
    if (!dev) return reply.status(403).send({ status: 'notfound' })
    const result: IssueResult = issueCodeForTicket(token, dev.hash)
    if (result.status === 'notfound') return reply.status(403).send(result)
    if (result.status === 'cooldown') {
      return reply.send({ ...result, cooldown_hours: Math.round(WECHAT_COOLDOWN_MS / 3600000) })
    }
    return reply.send(result)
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
    // 扫码领到的码绑定在领码浏览器（bdev）上：把 ?code= 链接转给别人也注册不了
    const boundDevice = getCodeBindingDevice(code)
    if (boundDevice) {
      const dev = readDevice(req)
      if (!dev || dev.hash !== boundDevice) {
        return reply.status(403).send({
          error: '该激活码已绑定领取它的浏览器，请回到领取激活码时的浏览器完成注册',
        })
      }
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

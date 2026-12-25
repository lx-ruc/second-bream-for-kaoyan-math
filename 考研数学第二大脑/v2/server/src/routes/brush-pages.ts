/**
 * 刷题网页版页面（注册前缀 /brush）：
 *   GET /brush/            登录页
 *   GET /brush/redeem      持久自动发货链接：展示微信扫码验证页；带 code 时是激活落地页（?stock= 是缺货/限流提示页）
 *   GET /brush/verify      微信「扫一扫」打开的验证地址：微信内置浏览器访问即自动通过
 *   GET /brush/app         登录墙：有刷题会话才吐出「真题档案室」登录版单文件
 *   GET /brush/mini        登录墙：有刷题会话才吐出小程序同款刷题网页（附赠模式，保留）
 *   GET /brush/admin       管理员自动发货页（沿用公式背诵的管理员登录态）
 *
 * 真题目录页约 8.5 MB，首次请求时在内存里预压缩 gzip / brotli，之后按 Accept-Encoding 直接发压缩结果，
 * 并带 ETag 支持 304，避免每次打开都重下整包。
 */
import { existsSync, readFileSync, statSync } from 'node:fs'
import crypto from 'node:crypto'
import path from 'node:path'
import { brotliCompressSync, constants as zlibConstants, gzipSync } from 'node:zlib'
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import { getBrushSession } from '../brush/auth.js'
import {
  WECHAT_COOKIE,
  WECHAT_COOLDOWN_MS,
  TOKEN_RE,
  getVerifyTicket,
  hashKey,
  markTicketScanned,
  wechatInCooldown,
} from '../brush/verify.js'
import { renderWechatVerifyHtml, type WechatVerifyState } from '../brush/wechat-html.js'
import { readCookie } from '../net.js'

/** 微信内置浏览器 Cookie：标识这台设备上的微信，用于「同一微信 24 小时内只领一次」。 */
const WECHAT_COOKIE_MAX_AGE = 365 * 24 * 3600
const WECHAT_UA_RE = /MicroMessenger/i

/**
 * 登录后写入的「显示名」Cookie：给页面脚本按用户名隔离 localStorage、并在顶栏显示当前账号。
 * 故意不加 HttpOnly（前端要读），它不是凭证——鉴权只看 HttpOnly 的 bsess；页面一律当纯文本渲染。
 */
const DISPLAY_COOKIE = 'buser'
const DISPLAY_COOKIE_MAX_AGE = 10 * 365 * 24 * 3600

/**
 * 真题档案室登录版单文件位置：优先环境变量，其次部署目录 ../dist，再退回仓库内 riemann-web/dist。
 * 仓库里 v2/server 到 riemann-web 是三级（.../考研数学第二大脑/v2/server → .../riemann-web）。
 */
const ARCHIVE_HTML_CANDIDATES = [
  process.env.BRUSH_HTML,
  path.resolve(process.cwd(), '..', 'dist', '黎曼考研刷题-档案室.html'),
  path.resolve(process.cwd(), '..', '..', 'riemann-web', 'dist', '黎曼考研刷题-档案室.html'),
  path.resolve(process.cwd(), '..', '..', '..', 'riemann-web', 'dist', '黎曼考研刷题-档案室.html'),
].filter((p): p is string => typeof p === 'string' && p.length > 0)

/** 小程序同款刷题网页（/brush/mini）单文件位置。 */
const MINI_HTML_CANDIDATES = [
  process.env.BRUSH_MINI_HTML,
  path.resolve(process.cwd(), '..', 'dist', '黎曼考研刷题.html'),
  path.resolve(process.cwd(), '..', '..', 'riemann-web', 'dist', '黎曼考研刷题.html'),
  path.resolve(process.cwd(), '..', '..', '..', 'riemann-web', 'dist', '黎曼考研刷题.html'),
].filter((p): p is string => typeof p === 'string' && p.length > 0)

const UPDATING_HTML =
  '<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">' +
  '<p style="font:16px/1.6 sans-serif;padding:32px">刷题页面正在更新，请稍后刷新重试。</p>'

function readPage(name: string): string {
  return readFileSync(path.resolve(process.cwd(), 'public', 'brush', name), 'utf-8')
}

interface HtmlAsset {
  source: string
  mtimeMs: number
  size: number
  html: string
  gzip: Buffer
  br: Buffer
  etag: string
}

const assetCache = new Map<string, HtmlAsset>()

/** 读单文件并缓存 HTML 与压缩结果；文件被替换（mtime/size 变化）后自动重建。 */
function loadAsset(candidates: readonly string[]): HtmlAsset | null {
  const found = candidates.find((p) => existsSync(p))
  if (!found) return null
  const st = statSync(found)
  const hit = assetCache.get(found)
  if (hit && hit.mtimeMs === st.mtimeMs && hit.size === st.size) return hit
  const html = readFileSync(found, 'utf-8')
  const raw = Buffer.from(html, 'utf-8')
  const asset: HtmlAsset = {
    source: found,
    mtimeMs: st.mtimeMs,
    size: st.size,
    html,
    gzip: gzipSync(raw, { level: 6 }),
    br: brotliCompressSync(raw, { params: { [zlibConstants.BROTLI_PARAM_QUALITY]: 5 } }),
    etag:
      '"' +
      crypto.createHash('sha1').update(found + ':' + st.mtimeMs + ':' + st.size).digest('hex').slice(0, 16) +
      '"',
  }
  assetCache.set(found, asset)
  return asset
}

function setDisplayNameCookie(reply: FastifyReply, username: string): void {
  reply.header(
    'set-cookie',
    `${DISPLAY_COOKIE}=${encodeURIComponent(username)}; Path=/brush; SameSite=Lax; Max-Age=${DISPLAY_COOKIE_MAX_AGE}`,
  )
}

function sendAsset(req: FastifyRequest, reply: FastifyReply, asset: HtmlAsset): FastifyReply {
  reply.header('Cache-Control', 'private, max-age=0, must-revalidate')
  reply.header('Vary', 'Accept-Encoding')
  reply.header('ETag', asset.etag)
  const inm = req.headers['if-none-match']
  if (typeof inm === 'string' && inm.split(',').some((t) => t.trim() === asset.etag)) {
    return reply.status(304).send()
  }
  const ae = String(req.headers['accept-encoding'] || '')
  if (/(^|[,\s])br([,\s;]|$)/.test(ae)) {
    reply.header('Content-Encoding', 'br')
    return reply.type('text/html; charset=utf-8').send(asset.br)
  }
  if (/(^|[,\s])gzip([,\s;]|$)/.test(ae)) {
    reply.header('Content-Encoding', 'gzip')
    return reply.type('text/html; charset=utf-8').send(asset.gzip)
  }
  return reply.type('text/html; charset=utf-8').send(asset.html)
}

function noStore(reply: FastifyReply): void {
  reply.header('Cache-Control', 'no-store')
}

function serveProtectedApp(
  req: FastifyRequest,
  reply: FastifyReply,
  candidates: readonly string[],
  missingLabel: string,
): FastifyReply {
  const session = getBrushSession(req)
  if (!session) return reply.redirect('/brush/')
  const asset = loadAsset(candidates)
  if (!asset) {
    req.log.error({ candidates }, `${missingLabel} html missing`)
    return reply.status(503).type('text/html; charset=utf-8').send(UPDATING_HTML)
  }
  setDisplayNameCookie(reply, session.username)
  return sendAsset(req, reply, asset)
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
   * 持久自动发货链接（不带 code）：展示「微信扫码验证」页。买家需用微信扫一扫页面上的二维码，
   * 扫码通过后原页面自动拿到一次性激活码。带 code 是激活落地页；?stock= 是缺货/限流提示。
   */
  app.get<{ Querystring: { code?: string; stock?: string } }>('/redeem', async (req, reply) => {
    noStore(reply)
    const hasCode = typeof req.query.code === 'string' && req.query.code.trim().length > 0
    const hasStockNotice = typeof req.query.stock === 'string' && req.query.stock.length > 0
    const page = hasCode || hasStockNotice ? 'redeem.html' : 'verify.html'
    reply.type('text/html; charset=utf-8').send(readPage(page))
  })

  /**
   * 微信扫码验证地址（二维码内容）。只有微信内置浏览器（UA 带 MicroMessenger）打开才放行：
   * 把票据标为已扫码，原页面轮询到后会自动发放激活码；同一个微信在冷却窗口内只能领一次。
   */
  app.get<{ Querystring: { t?: string } }>('/verify', async (req, reply) => {
    noStore(reply)
    const send = (state: WechatVerifyState, status = 200): FastifyReply =>
      reply
        .status(status)
        .type('text/html; charset=utf-8')
        .send(renderWechatVerifyHtml(state, Math.round(WECHAT_COOLDOWN_MS / 3600000)))

    const token = String(req.query.t || '').trim()
    if (!TOKEN_RE.test(token)) return send('invalid', 400)
    const ticket = getVerifyTicket(token)
    if (!ticket) return send('invalid', 400)

    const ua = String(req.headers['user-agent'] || '')
    if (!WECHAT_UA_RE.test(ua)) return send('not_wechat')

    if (ticket.status === 'issued') return send('issued')
    if (ticket.status === 'scanned') return send('ok')

    const now = Date.now()
    if (ticket.expires_at <= now) return send('expired')

    const existingWechat = readCookie(req.headers.cookie, WECHAT_COOKIE)
    const wechatRaw =
      existingWechat && TOKEN_RE.test(existingWechat) ? existingWechat : crypto.randomBytes(16).toString('hex')
    if (wechatRaw !== existingWechat) {
      reply.header(
        'set-cookie',
        `${WECHAT_COOKIE}=${wechatRaw}; Path=/brush; HttpOnly; SameSite=Lax; Max-Age=${WECHAT_COOKIE_MAX_AGE}`,
      )
    }
    const wechatHash = hashKey(wechatRaw)
    if (wechatInCooldown(wechatHash, now)) return send('cooldown')

    if (markTicketScanned(token, wechatHash, now)) return send('ok')
    // 并发下可能已被同一微信的另一次请求标为已扫码
    const fresh = getVerifyTicket(token)
    if (fresh?.status === 'issued') return send('issued')
    if (fresh?.status === 'scanned') return send('ok')
    return send('expired')
  })

  // 真题档案室（登录版）：登录墙。无刷题会话 302 回刷题登录页。
  app.get('/app', async (req, reply) => serveProtectedApp(req, reply, ARCHIVE_HTML_CANDIDATES, 'brush archive'))

  // 小程序同款刷题网页（附赠模式）：同样走登录墙。
  app.get('/mini', async (req, reply) => serveProtectedApp(req, reply, MINI_HTML_CANDIDATES, 'brush mini'))
}

/**
 * 刷题网页版页面（注册前缀 /brush）：
 *   GET /brush/            登录页
 *   GET /brush/redeem      持久自动发货链接：每次点击分一个一次性激活码；带 code 时是激活落地页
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
import { allocateBrushRedeemCode, findReservedBrushRedeemCode } from '../brush/db.js'
import { clientIp, createRateLimiter, readCookie } from '../net.js'

/** 持久自动发货链接每次点击分给买家的激活码预留时长：30 分钟（未注册自动释放）。 */
const REDEEM_RESERVE_MS = 30 * 60 * 1000
/** 同一设备靠 Cookie 复用已预留的码，刷新不会多占库存。 */
const RESERVE_COOKIE = 'bres'
/** 每个 IP 10 分钟内最多新分配 6 个码，防止单 IP 刷光库存。 */
const allocLimiter = createRateLimiter(6, 10 * 60 * 1000)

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

  // 真题档案室（登录版）：登录墙。无刷题会话 302 回刷题登录页。
  app.get('/app', async (req, reply) => serveProtectedApp(req, reply, ARCHIVE_HTML_CANDIDATES, 'brush archive'))

  // 小程序同款刷题网页（附赠模式）：同样走登录墙。
  app.get('/mini', async (req, reply) => serveProtectedApp(req, reply, MINI_HTML_CANDIDATES, 'brush mini'))
}

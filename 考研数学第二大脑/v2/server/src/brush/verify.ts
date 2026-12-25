/**
 * 微信扫码验证（防链接被随手转发）：
 *
 *  1. 买家打开持久发货链接 → 浏览器拿到长期设备 Cookie bdev，服务端为它建一张 5 分钟有效的一次性票据，
 *     页面展示二维码（内容是 /brush/verify?t=<token>）。
 *  2. 买家必须用微信「扫一扫」扫这个二维码：微信内置浏览器打开验证地址（UA 带 MicroMessenger），
 *     服务端把票据标为「已扫码」，并在微信浏览器里种下 bwx Cookie（按微信限频用）。
 *  3. 原页面轮询到已扫码 → 服务端自动发放一次性激活码（无需卖家点确认），并把该码绑定到领码浏览器（bdev）；
 *     只有这个浏览器能完成注册。
 *
 * 个人微信号本身没有可供服务端接收的回调接口，所以做不到「扫卖家个人二维码即自动通知」；
 * 这里用微信内置浏览器访问我们的验证地址来证明「确实用微信扫了」。
 */
import crypto from 'node:crypto'
import {
  brushDb,
  allocateBrushRedeemCode,
  getBrushRedeemCode,
  type BrushRedeemRow,
} from './db.js'

/** 二维码（票据）有效期：5 分钟。 */
export const VERIFY_TTL_MS = 5 * 60 * 1000
/** 激活码发给设备后的预留时长：30 分钟（未注册自动释放回库存）。 */
export const CODE_RESERVE_MS = 30 * 60 * 1000
/** 同一微信（bwx Cookie）在窗口内只能领取一次：默认 24 小时；BRUSH_WX_COOLDOWN_HOURS=0 关闭。 */
export const WECHAT_COOLDOWN_MS = (() => {
  const raw = process.env.BRUSH_WX_COOLDOWN_HOURS
  if (raw === undefined || raw === '') return 24 * 3600 * 1000
  const hours = Number(raw)
  return Number.isFinite(hours) && hours >= 0 ? hours * 3600 * 1000 : 24 * 3600 * 1000
})()

export const DEVICE_COOKIE = 'bdev'
export const WECHAT_COOKIE = 'bwx'
export const TOKEN_RE = /^[a-f0-9]{32}$/

export type TicketStatus = 'pending' | 'scanned' | 'issued'

export interface VerifyTicket {
  token: string
  device: string
  created_at: number
  expires_at: number
  status: TicketStatus
  scanned_at: number | null
  wechat: string | null
  issued_at: number | null
  issued_code: string | null
}

export type IssueResult =
  | { status: 'issued'; code: string }
  | { status: 'pending' }
  | { status: 'expired' }
  | { status: 'notfound' }
  | { status: 'cooldown' }
  | { status: 'stock_empty' }

export function hashKey(raw: string): string {
  return crypto.createHash('sha256').update(raw).digest('hex')
}

/** 新建票据（token 32 位十六进制）。 */
export function createVerifyTicket(deviceHash: string, ttlMs = VERIFY_TTL_MS, now = Date.now()): VerifyTicket {
  const token = crypto.randomBytes(16).toString('hex')
  brushDb
    .prepare('DELETE FROM brush_verify_tickets WHERE expires_at < ? AND status <> ?')
    .run(now - 24 * 3600 * 1000, 'issued')
  brushDb
    .prepare(
      'INSERT INTO brush_verify_tickets (token, device, created_at, expires_at, status) VALUES (?, ?, ?, ?, ?)',
    )
    .run(token, deviceHash, now, now + ttlMs, 'pending')
  return getVerifyTicket(token)!
}

const stmtGetTicket = brushDb.prepare<string[], VerifyTicket | undefined>(
  'SELECT * FROM brush_verify_tickets WHERE token = ?',
)
const stmtLatestDeviceTicket = brushDb.prepare<string[], VerifyTicket | undefined>(
  'SELECT * FROM brush_verify_tickets WHERE device = ? ORDER BY created_at DESC, rowid DESC LIMIT 1',
)
const stmtMarkScanned = brushDb.prepare(
  `UPDATE brush_verify_tickets SET status = 'scanned', scanned_at = ?, wechat = ?
   WHERE token = ? AND status = 'pending' AND expires_at > ?`,
)
const stmtCountRecentWechatIssued = brushDb.prepare<[string, number], { n: number }>(
  `SELECT COUNT(*) AS n FROM brush_verify_tickets
   WHERE wechat = ? AND status = 'issued' AND issued_at > ?`,
)
const stmtMarkIssued = brushDb.prepare(
  `UPDATE brush_verify_tickets SET status = 'issued', issued_at = ?, issued_code = ?
   WHERE token = ? AND status = 'scanned'`,
)
const stmtInsertBinding = brushDb.prepare(
  'INSERT OR REPLACE INTO brush_code_bindings (code, device, bound_at) VALUES (?, ?, ?)',
)
const stmtGetBinding = brushDb.prepare<[string], { code: string; device: string; bound_at: number } | undefined>(
  'SELECT * FROM brush_code_bindings WHERE code = ?',
)

export function getVerifyTicket(token: string): VerifyTicket | undefined {
  return stmtGetTicket.get(token)
}

export function latestTicketForDevice(deviceHash: string): VerifyTicket | undefined {
  return stmtLatestDeviceTicket.get(deviceHash)
}

/** 激活码当前是否还能用来注册（未用完、未过期）。 */
export function isCodeUsable(row: BrushRedeemRow | undefined, now = Date.now()): boolean {
  if (!row) return false
  if (row.expires_at !== null && row.expires_at <= now) return false
  if (row.max_uses > 0 && row.used_count >= row.max_uses) return false
  return true
}

/** 这个微信（bwx 哈希）在冷却窗口内是否已经领过码。 */
export function wechatInCooldown(wechatHash: string, now = Date.now()): boolean {
  if (WECHAT_COOLDOWN_MS <= 0) return false
  return (stmtCountRecentWechatIssued.get(wechatHash, now - WECHAT_COOLDOWN_MS)?.n ?? 0) > 0
}

/** 微信内置浏览器打开验证地址：把未过期的 pending 票据标为已扫码。 */
export function markTicketScanned(token: string, wechatHash: string, now = Date.now()): boolean {
  return stmtMarkScanned.run(now, wechatHash, token, now).changes === 1
}

/**
 * 原页面轮询到「已扫码」后领码：校验设备 → 微信冷却 → 占库存 → 写绑定，全部在同一事务里。
 * 重复调用幂等：已经发过的码还能用就原样返回。
 */
const issueTx = brushDb.transaction((token: string, deviceHash: string, now: number): IssueResult => {
  const t = getVerifyTicket(token)
  if (!t || t.device !== deviceHash) return { status: 'notfound' }
  if (t.status === 'issued' && t.issued_code) {
    return isCodeUsable(getBrushRedeemCode(t.issued_code), now)
      ? { status: 'issued', code: t.issued_code }
      : { status: 'expired' }
  }
  if (t.expires_at <= now) return { status: 'expired' }
  if (t.status !== 'scanned') return { status: 'pending' }
  if (t.wechat && wechatInCooldown(t.wechat, now)) return { status: 'cooldown' }
  const code = allocateBrushRedeemCode(CODE_RESERVE_MS, deviceHash)
  if (!code) return { status: 'stock_empty' }
  const marked = stmtMarkIssued.run(now, code, token)
  if (marked.changes !== 1) return { status: 'pending' }
  stmtInsertBinding.run(code, deviceHash, now)
  return { status: 'issued', code }
})

export function issueCodeForTicket(token: string, deviceHash: string, now = Date.now()): IssueResult {
  return issueTx(token, deviceHash, now)
}

/** 该激活码绑定的领取设备哈希；没有绑定（管理员直接发的链接/旧库存）返回 null。 */
export function getCodeBindingDevice(code: string): string | null {
  return stmtGetBinding.get(code)?.device ?? null
}

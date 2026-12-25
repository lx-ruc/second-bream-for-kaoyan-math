/**
 * 刷题网页版 SQLite 数据层。
 *
 * 使用独立数据库文件 brush-app.db（BRUSH_DB 可覆盖），与公式背诵的 users / redeem_codes
 * 完全隔离：买公式的账号登不进刷题，反之亦然。
 * 一次性占码全部走条件 UPDATE，better-sqlite3 同步单连接下 WHERE 原子成立，
 * changes === 1 才算占到，并发/重放必失败。
 */
import Database from 'better-sqlite3'
import { mkdirSync } from 'node:fs'
import path from 'node:path'

const DATA_DIR = process.env.BRUSH_DB
  ? path.dirname(process.env.BRUSH_DB)
  : path.resolve(process.cwd(), 'data')
mkdirSync(DATA_DIR, { recursive: true })

const DB_PATH = process.env.BRUSH_DB || path.join(DATA_DIR, 'brush-app.db')
export const brushDb = new Database(DB_PATH)
brushDb.pragma('journal_mode = WAL')

brushDb.exec(`
CREATE TABLE IF NOT EXISTS brush_users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  username TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
);
CREATE TABLE IF NOT EXISTS brush_redeem_codes (
  code TEXT PRIMARY KEY,
  created_at INTEGER NOT NULL,
  expires_at INTEGER,
  max_uses INTEGER NOT NULL DEFAULT 1,
  used_count INTEGER NOT NULL DEFAULT 0,
  last_used_at INTEGER,
  last_used_by TEXT,
  note TEXT,
  reserved_until INTEGER,
  reserved_by TEXT
);
-- 微信扫码验证票据：持久发货链接 → 一次性二维码 → 微信扫码 → 发放激活码
CREATE TABLE IF NOT EXISTS brush_verify_tickets (
  token TEXT PRIMARY KEY,
  device TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending',
  scanned_at INTEGER,
  wechat TEXT,
  issued_at INTEGER,
  issued_code TEXT
);
CREATE INDEX IF NOT EXISTS idx_brush_verify_device ON brush_verify_tickets(device, created_at);
CREATE INDEX IF NOT EXISTS idx_brush_verify_wechat ON brush_verify_tickets(wechat, issued_at);
-- 激活码领取绑定：领码的浏览器（bdev Cookie 哈希）才可用该码注册
CREATE TABLE IF NOT EXISTS brush_code_bindings (
  code TEXT PRIMARY KEY,
  device TEXT NOT NULL,
  bound_at INTEGER NOT NULL
);
`)

export interface BrushUserRow {
  id: number
  username: string
  password_hash: string
  created_at: string
}

export interface BrushRedeemRow {
  code: string
  created_at: number
  expires_at: number | null
  max_uses: number
  used_count: number
  last_used_at: number | null
  last_used_by: string | null
  note: string | null
  reserved_until: number | null
  reserved_by: string | null
}

const stmtInsertUser = brushDb.prepare('INSERT INTO brush_users (username, password_hash) VALUES (?, ?)')
const stmtUserByName = brushDb.prepare<string[], BrushUserRow | undefined>(
  'SELECT * FROM brush_users WHERE username = ?',
)
const stmtInsertRedeem = brushDb.prepare(
  'INSERT INTO brush_redeem_codes (code, created_at, expires_at, max_uses, note) VALUES (?, ?, ?, ?, ?)',
)
const stmtRedeem = brushDb.prepare<string[], BrushRedeemRow | undefined>(
  'SELECT * FROM brush_redeem_codes WHERE code = ?',
)
const stmtListRedeems = brushDb.prepare<[], BrushRedeemRow>(
  'SELECT * FROM brush_redeem_codes ORDER BY created_at DESC, code ASC LIMIT 500',
)
const stmtClaimRedeem = brushDb.prepare(
  `UPDATE brush_redeem_codes
   SET used_count = used_count + 1, last_used_at = ?, last_used_by = ?, reserved_until = NULL, reserved_by = NULL
   WHERE code = ?
     AND (expires_at IS NULL OR expires_at > ?)
     AND (max_uses = 0 OR used_count < max_uses)`,
)
const stmtReleaseReservations = brushDb.prepare(
  'UPDATE brush_redeem_codes SET reserved_until = NULL, reserved_by = NULL WHERE reserved_until IS NOT NULL AND reserved_until <= ?',
)
const stmtPickRandomRedeem = brushDb.prepare<[number, number], { code: string } | undefined>(
  `SELECT code FROM brush_redeem_codes
   WHERE max_uses > 0
     AND used_count < max_uses
     AND (expires_at IS NULL OR expires_at > ?)
     AND (reserved_until IS NULL OR reserved_until <= ?)
   ORDER BY RANDOM()
   LIMIT 1`,
)
const stmtReserveRedeem = brushDb.prepare(
  'UPDATE brush_redeem_codes SET reserved_until = ?, reserved_by = ? WHERE code = ? AND used_count < max_uses AND (reserved_until IS NULL OR reserved_until <= ?)',
)
const stmtFindReservedRedeem = brushDb.prepare<[string, number, number], { code: string } | undefined>(
  `SELECT code FROM brush_redeem_codes
   WHERE reserved_by = ?
     AND reserved_until > ?
     AND (expires_at IS NULL OR expires_at > ?)
     AND (max_uses = 0 OR used_count < max_uses)
   ORDER BY reserved_until DESC
   LIMIT 1`,
)

export function createBrushUser(username: string, passwordHash: string): BrushUserRow {
  stmtInsertUser.run(username, passwordHash)
  return getBrushUserByUsername(username)!
}

export function getBrushUserByUsername(username: string): BrushUserRow | undefined {
  return stmtUserByName.get(username)
}

export function insertBrushRedeemCode(
  code: string,
  expiresAt: number | null,
  maxUses: number,
  note: string | null,
): void {
  stmtInsertRedeem.run(code, Date.now(), expiresAt, maxUses, note)
}

export function getBrushRedeemCode(code: string): BrushRedeemRow | undefined {
  return stmtRedeem.get(code)
}

export function listBrushRedeemCodes(): BrushRedeemRow[] {
  return stmtListRedeems.all() as BrushRedeemRow[]
}

/** 原子占用一次激活次数。true=占到；false=不存在/已用完/已过期/正在预留中。 */
export function claimBrushRedeemCode(code: string, username: string): boolean {
  const info = stmtClaimRedeem.run(Date.now(), username, code, Date.now())
  return info.changes === 1
}

/**
 * 持久自动发货链接用：随机取一个可用的一次性激活码并短暂预留，
 * 同一时刻不会把同一个码发给两位买家；预留过期自动释放。返回 null 表示库存已发完。
 */
const allocateTx = brushDb.transaction((reserveMs: number, reservedBy: string | null): string | null => {
  const now = Date.now()
  stmtReleaseReservations.run(now)
  const pick = stmtPickRandomRedeem.get(now, now)
  if (!pick) return null
  const info = stmtReserveRedeem.run(now + reserveMs, reservedBy, pick.code, now)
  return info.changes === 1 ? pick.code : null
})

export function allocateBrushRedeemCode(reserveMs: number, reservedBy: string | null = null): string | null {
  return allocateTx(reserveMs, reservedBy)
}

/** 库存里是否还有当前可发的码（不含已预留/已用/已过期）。 */
export function hasAvailableBrushRedeemCode(now = Date.now()): boolean {
  return !!stmtPickRandomRedeem.get(now, now)
}

/** 同一台设备（预留令牌）重复点击返回它已预留的同一个码，不重复消耗库存。 */
export function findReservedBrushRedeemCode(reservedBy: string): string | null {
  const now = Date.now()
  return stmtFindReservedRedeem.get(reservedBy, now, now)?.code ?? null
}

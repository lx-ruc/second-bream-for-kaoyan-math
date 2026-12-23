/**
 * SQLite 数据层：用户 + 注册码 + 自动发货激活码。
 * 占码（一次性）必须走 claimCode / claimRedeemCode 的条件更新——better-sqlite3 同步单连接，
 * UPDATE 的 WHERE 原子成立，changes===1 才算占到，并发/重放必失败。
 */
import Database from 'better-sqlite3'
import { mkdirSync } from 'node:fs'
import path from 'node:path'

const DATA_DIR = process.env.FORMULA_DB
  ? path.dirname(process.env.FORMULA_DB)
  : path.resolve(process.cwd(), 'data')
mkdirSync(DATA_DIR, { recursive: true })

const DB_PATH = process.env.FORMULA_DB || path.join(DATA_DIR, 'formula-app.db')
export const db = new Database(DB_PATH)
db.pragma('journal_mode = WAL')

db.exec(`
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  username TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  is_admin INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
);
CREATE TABLE IF NOT EXISTS reg_codes (
  code TEXT PRIMARY KEY,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  used_at INTEGER,
  used_by TEXT
);
CREATE TABLE IF NOT EXISTS redeem_codes (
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
`)

// 老库补列（redeem_codes 早于 reserved_until / reserved_by 上线）
const redeemCols = db.prepare<[], { name: string }>('PRAGMA table_info(redeem_codes)').all()
const redeemColNames = new Set(redeemCols.map((c) => c.name))
if (!redeemColNames.has('reserved_until')) {
  db.exec('ALTER TABLE redeem_codes ADD COLUMN reserved_until INTEGER')
}
if (!redeemColNames.has('reserved_by')) {
  db.exec('ALTER TABLE redeem_codes ADD COLUMN reserved_by TEXT')
}

export interface UserRow {
  id: number
  username: string
  password_hash: string
  is_admin: number
  created_at: string
}

export interface CodeRow {
  code: string
  created_at: number
  expires_at: number
  used_at: number | null
  used_by: string | null
}

/** 自动发货激活码：max_uses = 0 表示不限次数；expires_at = null 表示长期有效。 */
export interface RedeemRow {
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

const stmtCountUsers = db.prepare<number[], { n: number }>('SELECT COUNT(*) AS n FROM users')
const stmtInsertUser = db.prepare(
  'INSERT INTO users (username, password_hash, is_admin) VALUES (?, ?, ?)',
)
const stmtUserByName = db.prepare<string[], UserRow | undefined>(
  'SELECT * FROM users WHERE username = ?',
)
const stmtInsertCode = db.prepare(
  'INSERT INTO reg_codes (code, created_at, expires_at) VALUES (?, ?, ?)',
)
const stmtCode = db.prepare<string[], CodeRow | undefined>(
  'SELECT * FROM reg_codes WHERE code = ?',
)
const stmtListCodes = db.prepare<[], CodeRow>(
  'SELECT * FROM reg_codes ORDER BY created_at DESC LIMIT 200',
)
const stmtClaimCode = db.prepare(
  `UPDATE reg_codes SET used_at = ?, used_by = ?
   WHERE code = ? AND used_at IS NULL AND expires_at > ?`,
)
const stmtInsertRedeem = db.prepare(
  'INSERT INTO redeem_codes (code, created_at, expires_at, max_uses, note) VALUES (?, ?, ?, ?, ?)',
)
const stmtRedeem = db.prepare<string[], RedeemRow | undefined>(
  'SELECT * FROM redeem_codes WHERE code = ?',
)
const stmtListRedeems = db.prepare<[], RedeemRow>(
  'SELECT * FROM redeem_codes ORDER BY created_at DESC, code ASC LIMIT 500',
)
const stmtClaimRedeem = db.prepare(
  `UPDATE redeem_codes
   SET used_count = used_count + 1, last_used_at = ?, last_used_by = ?, reserved_until = NULL, reserved_by = NULL
   WHERE code = ?
     AND (expires_at IS NULL OR expires_at > ?)
     AND (max_uses = 0 OR used_count < max_uses)`,
)
const stmtReleaseReservations = db.prepare(
  'UPDATE redeem_codes SET reserved_until = NULL, reserved_by = NULL WHERE reserved_until IS NOT NULL AND reserved_until <= ?',
)
const stmtPickRandomRedeem = db.prepare<[number, number], { code: string } | undefined>(
  `SELECT code FROM redeem_codes
   WHERE max_uses > 0
     AND used_count < max_uses
     AND (expires_at IS NULL OR expires_at > ?)
     AND (reserved_until IS NULL OR reserved_until <= ?)
   ORDER BY RANDOM()
   LIMIT 1`,
)
const stmtReserveRedeem = db.prepare(
  'UPDATE redeem_codes SET reserved_until = ?, reserved_by = ? WHERE code = ? AND used_count < max_uses AND (reserved_until IS NULL OR reserved_until <= ?)',
)
const stmtFindReservedRedeem = db.prepare<[string, number, number], { code: string } | undefined>(
  `SELECT code FROM redeem_codes
   WHERE reserved_by = ?
     AND reserved_until > ?
     AND (expires_at IS NULL OR expires_at > ?)
     AND (max_uses = 0 OR used_count < max_uses)
   ORDER BY reserved_until DESC
   LIMIT 1`,
)

export function countUsers(): number {
  return stmtCountUsers.get()!.n
}

export function createUser(username: string, passwordHash: string, isAdmin = false): UserRow {
  const info = stmtInsertUser.run(username, passwordHash, isAdmin ? 1 : 0)
  return getUserByUsername(username)!
}

export function getUserByUsername(username: string): UserRow | undefined {
  return stmtUserByName.get(username)
}

export function insertCode(code: string, expiresAt: number): void {
  stmtInsertCode.run(code, Date.now(), expiresAt)
}

export function getCode(code: string): CodeRow | undefined {
  return stmtCode.get(code)
}

export function listCodes(): CodeRow[] {
  return stmtListCodes.all() as CodeRow[]
}

/** 原子占码。true=占到（码有效且首次使用）；false=不存在/已用/过期。 */
export function claimCode(code: string, username: string): boolean {
  const info = stmtClaimCode.run(Date.now(), username, code, Date.now())
  return info.changes === 1
}

export function insertRedeemCode(
  code: string,
  expiresAt: number | null,
  maxUses: number,
  note: string | null,
): void {
  stmtInsertRedeem.run(code, Date.now(), expiresAt, maxUses, note)
}

export function getRedeemCode(code: string): RedeemRow | undefined {
  return stmtRedeem.get(code)
}

export function listRedeemCodes(): RedeemRow[] {
  return stmtListRedeems.all() as RedeemRow[]
}

/** 原子占用一次激活次数。true=占到；false=不存在/已用完/已过期。 */
export function claimRedeemCode(code: string, username: string): boolean {
  const info = stmtClaimRedeem.run(Date.now(), username, code, Date.now())
  return info.changes === 1
}

/**
 * 持久自动发货链接用：从库存里随机取一个可用的一次性激活码并短暂预留，
 * 同一时刻不会把同一个码发给两位买家；预留过期自动释放，可再次发出。
 * 返回 null 表示库存已发完。
 */
const allocateRedeemTx = db.transaction((reserveMs: number, reservedBy: string | null): string | null => {
  const now = Date.now()
  stmtReleaseReservations.run(now)
  const pick = stmtPickRandomRedeem.get(now, now)
  if (!pick) return null
  const info = stmtReserveRedeem.run(now + reserveMs, reservedBy, pick.code, now)
  return info.changes === 1 ? pick.code : null
})

export function allocateRedeemCode(reserveMs: number, reservedBy: string | null = null): string | null {
  return allocateRedeemTx(reserveMs, reservedBy)
}

/** 同一台设备（预留令牌）刷新/重复点击时，优先返回它已预留的同一个码，避免反复消耗库存。 */
export function findReservedRedeemCode(reservedBy: string): string | null {
  const now = Date.now()
  return stmtFindReservedRedeem.get(reservedBy, now, now)?.code ?? null
}

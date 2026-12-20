/**
 * SQLite 数据层：用户 + 注册码。
 * 占码（一次性）必须走 claimCode 的条件更新——better-sqlite3 同步单连接，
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
`)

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

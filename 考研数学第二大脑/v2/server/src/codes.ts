/**
 * 激活码/注册码生成器：Crockford Base32，去掉 0/O/1/I 易混字符，12 位约 60 bit 随机量。
 */
import crypto from 'node:crypto'

const ALPHABET = '23456789ABCDEFGHJKMNPQRSTVWXYZ'

export function newCode(len = 12): string {
  const bytes = crypto.randomBytes(len)
  let out = ''
  for (let i = 0; i < len; i++) out += ALPHABET[bytes[i] % ALPHABET.length]
  return out
}

/** 用户输入归一：去首尾空白并转大写（链接里的大小写/手输都能命中）。 */
export function normalizeCode(raw: unknown): string {
  return String(raw ?? '').trim().toUpperCase()
}

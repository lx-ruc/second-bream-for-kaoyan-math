/**
 * 管理 API：生成注册码（返回完整注册链接）、注册码列表。仅管理员。
 */
import crypto from 'node:crypto'
import type { FastifyInstance } from 'fastify'
import { requireAuth, requireAdmin, type Session } from '../auth.js'
import { insertCode, listCodes } from '../db.js'
import { CODE_TTL_MS } from './auth.js'

// Crockford Base32：去掉 0/O/1/I 易混字符
const ALPHABET = '23456789ABCDEFGHJKMNPQRSTVWXYZ'

function newCode(len = 12): string {
  const bytes = crypto.randomBytes(len)
  let out = ''
  for (let i = 0; i < len; i++) out += ALPHABET[bytes[i] % ALPHABET.length]
  return out
}

export async function adminRoutes(app: FastifyInstance): Promise<void> {
  app.post(
    '/api/admin/codes',
    { preHandler: [requireAuth, requireAdmin] },
    async (req, reply) => {
      // 极小概率撞码，重试三次
      for (let i = 0; i < 3; i++) {
        const code = newCode()
        const expiresAt = Date.now() + CODE_TTL_MS
        try {
          insertCode(code, expiresAt)
          const origin = `${req.protocol}://${req.headers.host}`
          return reply.status(201).send({
            code,
            url: `${origin}/register?code=${code}`,
            expires_at: expiresAt,
            ttl_sec: CODE_TTL_MS / 1000,
          })
        } catch (e) {
          if (i === 2) throw e
        }
      }
    },
  )

  app.get(
    '/api/admin/codes',
    { preHandler: [requireAuth, requireAdmin] },
    async (_req, reply) => {
      const now = Date.now()
      const rows = listCodes().map((r) => ({
        code: r.code,
        created_at: r.created_at,
        expires_at: r.expires_at,
        used_at: r.used_at,
        used_by: r.used_by,
        status: r.used_at ? 'used' : r.expires_at <= now ? 'expired' : 'valid',
      }))
      return reply.send({ codes: rows })
    },
  )
}

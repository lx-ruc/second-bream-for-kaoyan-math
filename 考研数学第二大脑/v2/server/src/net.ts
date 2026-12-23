/**
 * HTTP 小工具：取客户端 IP（支持反代 X-Forwarded-For）与内存滑动窗口限流。
 */
export function clientIp(req: { headers: Record<string, unknown>; ip?: string }): string {
  const xff = req.headers['x-forwarded-for']
  if (typeof xff === 'string' && xff.length) return xff.split(',')[0].trim()
  return req.ip || 'unknown'
}

export interface RateLimiter {
  allow(key: string): boolean
}

/** 每 key 在 windowMs 内最多 max 次。用于公网匿名入口的防刷护栏。 */
export function createRateLimiter(max: number, windowMs: number): RateLimiter {
  const hits = new Map<string, number[]>()
  return {
    allow(key: string): boolean {
      const now = Date.now()
      const list = (hits.get(key) ?? []).filter((t) => now - t < windowMs)
      if (list.length >= max) {
        hits.set(key, list)
        return false
      }
      list.push(now)
      hits.set(key, list)
      if (hits.size > 5000) {
        for (const [k, v] of hits) {
          if (v.length === 0 || now - v[v.length - 1] >= windowMs) hits.delete(k)
        }
      }
      return true
    },
  }
}

/** 从 Cookie 头里读一个值（简单解析，已足够本服务自用）。 */
export function readCookie(header: string | undefined, name: string): string | undefined {
  if (!header) return undefined
  for (const pair of header.split(';')) {
    const i = pair.indexOf('=')
    if (i > 0 && pair.slice(0, i).trim() === name) return pair.slice(i + 1).trim()
  }
  return undefined
}

/**
 * HTTP 小工具：取客户端 IP 与内存滑动窗口限流。
 *
 * 客户端 IP 默认只信 socket 对端地址（req.ip），不信任 X-Forwarded-For——
 * 否则公开端口上任何人都能伪造请求头绕过限流。只有明确配置 TRUST_PROXY=1
 * 且服务确实藏在可信反代后面时才启用 XFF。
 */
export function clientIp(req: { headers: Record<string, unknown>; ip?: string }): string {
  if (process.env.TRUST_PROXY === '1') {
    const xff = req.headers['x-forwarded-for']
    if (typeof xff === 'string' && xff.length) {
      const last = xff.split(',').map((s) => s.trim()).filter(Boolean).at(-1)
      if (last) return last
    }
  }
  return req.ip || 'unknown'
}

export interface RateLimiter {
  allow(key: string): boolean
}

const MAX_BUCKETS = 5000

/** 每 key 在 windowMs 内最多 max 次。桶数量有硬上限，内存不会随伪造 key 无限增长。 */
export function createRateLimiter(max: number, windowMs: number): RateLimiter {
  const hits = new Map<string, number[]>()
  return {
    allow(key: string): boolean {
      const now = Date.now()
      let list = hits.get(key)
      if (list) {
        // 重建数组并移到 Map 末尾，保持 LRU 顺序
        list = list.filter((t) => now - t < windowMs)
        hits.delete(key)
      } else {
        list = []
        if (hits.size >= MAX_BUCKETS) {
          const oldest = hits.keys().next().value
          if (oldest !== undefined) hits.delete(oldest)
        }
      }
      if (list.length >= max) {
        hits.set(key, list)
        return false
      }
      list.push(now)
      hits.set(key, list)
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

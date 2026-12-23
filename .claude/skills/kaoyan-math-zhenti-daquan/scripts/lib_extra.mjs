#!/usr/bin/env node
/**
 * 考研数学第二大脑 · 扩展数据共享库（迁移自小程序数据层，Node 18+ 零依赖）
 *
 * 数据文件都在 data/ 下：
 *   kp-tree.json          考点树：标准思路族 fam、出场题目 qs
 *   kp-archive.json       1987–2008 逐题判定的考点出场统计
 *   kp-prior.json         考频先验评分（F/D/S/rank）
 *   prior.json            考频先验明细表（章节/题型/考点/考频/难度/分值）
 *   formulas.json         公式随身看（公式卡）
 *   syllabus.json         官方大纲章节与考试内容条目
 *   syllabus-kp-map.json  大纲原子考点 → 真题考点 id 映射
 *   rubric.json           值不值得刷评分权重（与小程序 data/rubric.js 同源）
 *   decade.json           40 年真题年份/题量聚合
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = path.dirname(fileURLToPath(import.meta.url))
export const DATA_DIR = path.resolve(HERE, '..', 'data')

const cache = new Map()

/** 读取 data/<name>，失败时给出明确路径。 */
export function loadData(name) {
  if (cache.has(name)) return cache.get(name)
  const file = path.join(DATA_DIR, name)
  if (!fs.existsSync(file)) throw new Error(`找不到数据文件：${file}`)
  try {
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8'))
    cache.set(name, parsed)
    return parsed
  } catch (error) {
    throw new Error(`数据文件解析失败：${file}（${error.message}）`)
  }
}

export const VOL_NAME = { '1': '数学一', '2': '数学二', '3': '数学三', 数学一: '1', 数学二: '2', 数学三: '3' }
export const RECENT_FROM = 2021

/** 考点树索引：id → node。 */
export function loadKpTree() {
  return loadData('kp-tree.json').nodes || []
}

export function kpById() {
  const map = new Map()
  for (const n of loadKpTree()) map.set(n.id, n)
  return map
}

/** 某考点在某卷的出场统计（2009–2026）：total/n6/old/years/first/last。 */
export function heatOf(node, vol) {
  const qs = (node.qs || []).filter((q) => !vol || String(q[0]) === String(vol))
  let n6 = 0
  let old = 0
  const seen = new Set()
  let first = 0
  let last = 0
  for (const q of qs) {
    const y = q[1]
    if (y >= RECENT_FROM) n6++
    else old++
    seen.add(y)
    if (!first || y < first) first = y
    if (y > last) last = y
  }
  return { total: qs.length, n6, old, years: seen.size, first, last }
}

/** 1987–2008 逐题判定的出场统计。 */
export function archHeatOf(node, vol) {
  const arch = loadData('kp-archive.json')
  const s = arch.kps[node.id]
  if (!s) return { n: 0, years: 0, first: 0, last: 0 }
  const keys = vol ? [String(vol)] : Object.keys(s)
  let n = 0
  const seen = new Set()
  let first = 0
  let last = 0
  for (const v of keys) {
    const x = s[v]
    if (!x) continue
    n += x.t
    for (const y of Object.keys(x.y || {})) {
      const yy = Number(y)
      seen.add(yy)
      if (!first || yy < first) first = yy
      if (yy > last) last = yy
    }
  }
  return { n, years: seen.size, first, last }
}

/**
 * 全段（1987–2026）出场统计，四段并列：arc 1987–2008（题面判定）/ old 2009–2020 / n6 2021–2026 / all 合计。
 * 不把 arc 与 old/n6 混为同一可信度，各段分别给出。
 */
export function fullHeatOf(node, vol) {
  const h = heatOf(node, vol)
  const a = archHeatOf(node, vol)
  return {
    arc: a.n,
    arcYears: a.years,
    arcFirst: a.first,
    arcLast: a.last,
    old: h.old,
    n6: h.n6,
    total09: h.total,
    all: a.n + h.total,
    years09: h.years,
    first09: h.first,
    last09: h.last,
  }
}

/** 1987–2026 逐年出场次数（arc 段来自题面判定，图上应区分）。 */
export function yearBars40(node, vol) {
  const map = new Map()
  for (const q of node.qs || []) {
    if (vol && String(q[0]) !== String(vol)) continue
    map.set(q[1], (map.get(q[1]) || 0) + 1)
  }
  const arch = loadData('kp-archive.json').kps[node.id]
  if (arch) {
    for (const v of vol ? [String(vol)] : Object.keys(arch)) {
      const x = arch[v]
      if (!x) continue
      for (const [y, cnt] of Object.entries(x.y || {})) map.set(Number(y), (map.get(Number(y)) || 0) + cnt)
    }
  }
  const out = []
  for (let y = 1987; y <= 2026; y++) {
    out.push({ y, n: map.get(y) || 0, era: y <= 2008 ? 'arc' : y >= RECENT_FROM ? 'recent' : 'mid' })
  }
  return out
}

/** 按名称或 id 模糊匹配考点节点。 */
export function findKpNodes(query) {
  const q = String(query || '').trim()
  if (!q) return []
  const nodes = loadKpTree()
  const exact = nodes.filter((n) => n.id === q || n.name === q)
  if (exact.length) return exact
  return nodes.filter((n) => n.name.includes(q) || n.id.includes(q))
}

/** 考频先验（S 综合分）按卷过滤并排序。 */
export function kpPriorRows(paper) {
  const data = loadData('kp-prior.json')
  const vol = paper ? VOL_NAME[paper] || paper : null
  const rows = (data.kp || []).filter((k) => !vol || (k.scope || []).map(String).includes(String(vol)))
  return { rows, meta: data.meta }
}

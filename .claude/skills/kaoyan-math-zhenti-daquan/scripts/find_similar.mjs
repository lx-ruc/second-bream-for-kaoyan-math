#!/usr/bin/env node
/**
 * 考研数学真题相似检索（1987–2026，数一/数二/数三，共 2827 道，含答案与解析）。
 *
 * 用法：
 *   node find_similar.mjs --query "题目文本或 LaTeX" [--paper 数学二] [--kp "定积分的计算"] [--top 8] [--full]
 *   node find_similar.mjs --query-file /tmp/problem.txt --paper 数学二 --top 8 --full
 *   node find_similar.mjs --kp "定积分的计算" --paper 数学二 --top 6 --full   # 按考点直接推题
 *   node find_similar.mjs --list-kps [--paper 数学二]
 *   node find_similar.mjs --stats
 * 参数：
 *   --from 1987 --to 2026      年份区间（默认到 2026；2027 为扫描待补，默认排除）
 *   --include-pending          是否包含 2027 等待补答案的题
 *   --json                     输出 JSON（供程序处理）
 *   --full                     输出完整解析
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { occurrencesOf, papersAndNos, citeQuestion } from './lib_qbank.mjs'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const SKILL = path.resolve(HERE, '..')
const DATA_PATH = path.join(SKILL, 'data', 'qbank.json')
const PAPER_ALIAS = { 1: '数学一', 2: '数学二', 3: '数学三', '一': '数学一', '二': '数学二', '三': '数学三', 数一: '数学一', 数二: '数学二', 数三: '数学三' }

function parseArgs(argv) {
  const args = { top: 10, from: 1987, to: 2026, full: false, json: false, includePending: false }
  const valueOpts = new Set(['--query', '--query-file', '--paper', '--kp', '--from', '--to', '--top'])
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (valueOpts.has(a)) {
      const v = argv[++i]
      if (v === undefined) fail(`参数 ${a} 缺少值`)
      if (a === '--query') args.query = v
      else if (a === '--query-file') args.query = fs.readFileSync(v, 'utf8')
      else if (a === '--paper') args.paper = v
      else if (a === '--kp') args.kp = v
      else if (a === '--from') args.from = Number(v)
      else if (a === '--to') args.to = Number(v)
      else if (a === '--top') args.top = Number(v)
    } else if (a === '--full') args.full = true
    else if (a === '--json') args.json = true
    else if (a === '--include-pending') args.includePending = true
    else if (a === '--list-kps') args.listKps = true
    else if (a === '--stats') args.stats = true
    else if (a === '--help' || a === '-h') args.help = true
    else if (a.startsWith('--')) fail(`未知参数: ${a}`)
    else if (!args.query) args.query = a
    else fail(`多余的参数: ${a}`)
  }
  if (!Number.isInteger(args.top) || args.top < 1 || args.top > 50) fail('--top 需为 1-50 的整数')
  if (!Number.isInteger(args.from) || !Number.isInteger(args.to)) fail('--from/--to 需为年份')
  return args
}

function fail(msg) {
  console.error('错误：' + msg)
  process.exit(2)
}

const HELP = `考研数学真题相似检索（1987–2026）
用法：
  node find_similar.mjs --query "题目文本或 LaTeX" [--paper 数学二] [--kp "考点名"] [--top 8] [--full] [--json]
  node find_similar.mjs --query-file /tmp/problem.txt --paper 数学二 --top 8 --full
  node find_similar.mjs --kp "定积分的计算" --paper 数学二 --top 6 --full
  node find_similar.mjs --list-kps [--paper 数学二]
  node find_similar.mjs --stats`

/* ---------------- 文本归一与分词 ---------------- */

const CJK_RE = /[一-鿿]+/g
const LATIN_RE = /[a-z][a-z0-9]{1,}|[0-9]+[a-z][a-z0-9]*/g

/** 把 LaTeX / Unicode 数学文本转成便于中文+数学词分词的文本。 */
function normalizeSearchText(raw) {
  let s = String(raw || '')
  s = s.replace(/\\begin\{[^}]*\}|\\end\{[^}]*\}/g, ' ')
  s = s.replace(/\\(?:left|right|displaystyle|limits|quad|qquad|big|Big|bigg|Bigg)\b/g, ' ')
  s = s.replace(/\\[,;:!]/g, ' ')
  s = s.replace(/\\(?:frac|dfrac|tfrac)\b/g, ' 分式 ')
  s = s.replace(/\\(?:int|iint|iiint|oint|oiint)\b/g, ' 积分 ')
  s = s.replace(/\\(?:lim|limits)\b/g, ' 极限 ')
  s = s.replace(/\\(?:sum|prod)\b/g, ' 级数 ')
  s = s.replace(/\\(?:partial)\b/g, ' 偏导 ')
  s = s.replace(/\\(?:infty)\b/g, ' 无穷 ')
  s = s.replace(/\\(?:sqrt|root)\b/g, ' 根式 ')
  s = s.replace(/\\(?:sin|cos|tan|cot|sec|csc|arcsin|arccos|arctan)\b/g, (m) => ' ' + m.slice(1) + ' ')
  s = s.replace(/\\(?:ln|log|exp|max|min|det|rank|tr)\b/g, (m) => ' ' + m.slice(1) + ' ')
  s = s.replace(/\\(?:matrix|pmatrix|bmatrix|vmatrix|Bmatrix|array)\b/g, ' 矩阵 ')
  s = s.replace(/\\(?:alpha|beta|gamma|theta|lambda|mu|sigma|xi|eta|rho|phi|psi|omega|delta|epsilon|zeta|tau|nu)\b/g, ' ')
  s = s.replace(/\\[a-zA-Z]+/g, ' ')
  s = s.replace(/∫|∬|∭|∮/g, ' 积分 ')
  s = s.replace(/∑|∏/g, ' 级数 ')
  s = s.replace(/∂/g, ' 偏导 ')
  s = s.replace(/∞/g, ' 无穷 ')
  s = s.replace(/√/g, ' 根式 ')
  s = s.replace(/[→⟶⇒⇔]/g, ' ')
  return s.toLowerCase()
}

function tokenize(raw) {
  const s = normalizeSearchText(raw)
  const tokens = []
  let m
  CJK_RE.lastIndex = 0
  while ((m = CJK_RE.exec(s))) {
    const run = m[0]
    if (run.length === 1) tokens.push(run)
    else for (let i = 0; i < run.length - 1; i++) tokens.push(run.slice(i, i + 2))
  }
  LATIN_RE.lastIndex = 0
  while ((m = LATIN_RE.exec(s))) tokens.push(m[0])
  return tokens
}

/** 用于原题判定的粗略归一（去标点/空白/LaTeX 命令）。 */
function compact(raw) {
  return normalizeSearchText(raw)
    .replace(/\\[a-z]+/g, '')
    .replace(/[^a-z0-9一-鿿]/g, '')
}

/* ---------------- 加载与索引 ---------------- */

function normalizePaper(raw) {
  if (!raw) return undefined
  const s = String(raw).trim()
  if (['数学一', '数学二', '数学三'].includes(s)) return s
  return PAPER_ALIAS[s]
}

function loadBank() {
  if (!fs.existsSync(DATA_PATH)) fail(`找不到题库数据 ${DATA_PATH}，请先运行 node scripts/build_data.mjs`)
  return JSON.parse(fs.readFileSync(DATA_PATH, 'utf8'))
}

function buildIndex(bank) {
  const docs = []
  const df = new Map()
  let totalLen = 0
  for (const q of bank.questions) {
    const text = `${q.kp} ${q.kp} ${q.chapter} ${q.stem} ${Object.values(q.options || {}).join(' ')}`
    const toks = tokenize(text)
    const tf = new Map()
    for (const t of toks) tf.set(t, (tf.get(t) || 0) + 1)
    for (const t of tf.keys()) df.set(t, (df.get(t) || 0) + 1)
    totalLen += toks.length
    docs.push({ tf, len: toks.length })
  }
  return { docs, df, avgdl: totalLen / Math.max(docs.length, 1), N: docs.length }
}

function idfOf(index, term) {
  const n = index.df.get(term) || 0
  return Math.log(1 + (index.N - n + 0.5) / (n + 0.5))
}

function bm25Score(index, doc, queryTf) {
  let score = 0
  for (const [t, qf] of queryTf) {
    const f = doc.tf.get(t)
    if (!f) continue
    const idf = idfOf(index, t)
    const denom = f + 1.5 * (1 - 0.75 + 0.75 * doc.len / index.avgdl)
    score += idf * ((f * 2.5) / denom) * Math.min(1 + Math.log(qf), 2)
  }
  return score
}

function weightedVector(index, tf) {
  const vec = new Map()
  let norm = 0
  for (const [t, f] of tf) {
    const w = (1 + Math.log(f)) * idfOf(index, t)
    vec.set(t, w)
    norm += w * w
  }
  return { vec, norm: Math.sqrt(norm) }
}

function cosine(a, b) {
  if (!a.norm || !b.norm) return 0
  let dot = 0
  const [small, big] = a.vec.size <= b.vec.size ? [a.vec, b.vec] : [b.vec, a.vec]
  for (const [t, w] of small) {
    const w2 = big.get(t)
    if (w2) dot += w * w2
  }
  return dot / (a.norm * b.norm)
}

function queryVector(index, tokens) {
  const tf = new Map()
  for (const t of tokens) tf.set(t, (tf.get(t) || 0) + 1)
  return { tf, vec: weightedVector(index, tf) }
}

/** 考点过滤：优先精确匹配考点名（避免「定积分的计算」把「不定积分的计算」也算进来），无精确名时按子串匹配。 */
function resolveKpFilter(bank, kpFilter, paper) {
  if (!kpFilter) return null
  const f = kpFilter.trim().toLowerCase()
  const pool = bank.kps.filter((k) => !paper || k.paper === paper)
  const exact = pool.filter((k) => k.name.toLowerCase() === f || k.id.toLowerCase() === f)
  if (exact.length) return { type: 'ids', ids: new Set(exact.map((k) => k.id)) }
  return { type: 'substr', value: f }
}

function matchKp(q, kpMatcher) {
  if (!kpMatcher) return true
  if (kpMatcher.type === 'ids') return kpMatcher.ids.has(q.kpId)
  return q.kpId.toLowerCase() === kpMatcher.value || q.kp.toLowerCase().includes(kpMatcher.value)
}

function filterCandidates(bank, args, paper, kpMatcher) {
  return bank.questions.filter((q) => {
    if (q.year < args.from || q.year > args.to) return false
    if (paper && q.paper !== paper) return false
    if (q.pending && !args.includePending) return false
    if (!matchKp(q, kpMatcher)) return false
    return true
  })
}

/* ---------------- 输出 ---------------- */

function formatQuestion(q, rank, extra = {}) {
  const occ = extra.occurrences || [{ paper: q.paper, no: q.no, score: q.score }]
  const multi = occ.length > 1
  const scoreVary = multi && new Set(occ.map((o) => o.score ?? null)).size > 1
  // 同题多卷（数一/数二/数三都出过这道题）：年份只写一次，所有卷别·题号都写上
  const cite = multi
    ? `${q.year} 年 · ` + occ.map((o) => `${o.paper} 第 ${o.no} 题${scoreVary && o.score ? `（${o.score} 分）` : ''}`).join(' / ')
    : `${q.year} 年 · ${q.paper} 第 ${q.no} 题`
  const score = !scoreVary && q.score ? `（${q.score} 分）` : ''
  const head = `### ${rank}. ${cite} · ${q.type}${score} · 考点：${q.kp}`
  const lines = [head]
  if (multi) lines.push(`- 同题多卷：这道真题在 ${occ.length} 套试卷都出现（${papersAndNos(bank, q)}），按题库 id 去重只列一条`)
  const sim = extra.similarity !== undefined ? ` · 相关度 ${extra.similarity.toFixed(2)}` : ''
  const flags = []
  if (extra.likelyOriginal) flags.push('⚠️ 疑似原题/高度重合')
  if (q.pending) flags.push('（待补答案）')
  lines.push(`- 章节：${q.subject} / ${q.chapter}${q.srcPaper ? ` · 历史卷别：${q.srcPaper}` : ''}${sim}${flags.length ? ' · ' + flags.join(' ') : ''}`)
  const stem = q.stemTex || q.stem
  lines.push(`- 题干：${stem}`)
  const opts = q.optionsTex && Object.keys(q.optionsTex).length ? q.optionsTex : q.options
  const optEntries = Object.entries(opts || {})
  if (optEntries.length) {
    lines.push('- 选项：')
    for (const [k, v] of optEntries) lines.push(`  - ${k}. ${v}`)
  }
  if (!q.pending) {
    lines.push(`- 答案：${q.answerTex || q.answer || '（无）'}`)
    if (extra.full) {
      const sol = q.solutionTex || q.solution || '（无解析）'
      lines.push(`- 解析：${sol}`)
    } else {
      lines.push(`- 解析：${extra.full ? '' : '（加 --full 查看完整解析）'}`)
    }
  }
  lines.push(`- id=${q.id}`)
  return lines.join('\n')
}

/* ---------------- 主流程 ---------------- */

const args = parseArgs(process.argv.slice(2))
if (args.help) {
  console.log(HELP)
  process.exit(0)
}
const bank = loadBank()
const paper = normalizePaper(args.paper)
if (args.paper && !paper) fail(`--paper 只支持 数学一/数学二/数学三（或 1/2/3），收到：${args.paper}`)
if (args.to < args.from) fail('--to 不能小于 --from')

if (args.stats) {
  const counts = {}
  for (const q of bank.questions) {
    if (q.pending) continue
    const key = q.paper
    counts[key] = counts[key] || { count: 0, from: q.year, to: q.year }
    counts[key].count++
    counts[key].from = Math.min(counts[key].from, q.year)
    counts[key].to = Math.max(counts[key].to, q.year)
  }
  console.log(JSON.stringify({ total: bank.questions.length, excludedPending: true, byPaper: counts, kps: bank.kps.length }, null, 2))
  process.exit(0)
}

if (args.listKps) {
  const list = bank.kps.filter((k) => !paper || k.paper === paper)
  if (args.json) {
    console.log(JSON.stringify(list, null, 2))
  } else {
    const byPaper = {}
    for (const k of list) {
      byPaper[k.paper] = byPaper[k.paper] || {}
      byPaper[k.paper][k.chapter] = byPaper[k.paper][k.chapter] || []
      byPaper[k.paper][k.chapter].push(k)
    }
    for (const p of Object.keys(byPaper)) {
      console.log(`\n## ${p}`)
      for (const ch of Object.keys(byPaper[p])) {
        console.log(`\n### ${ch}`)
        for (const k of byPaper[p][ch]) {
          console.log(`- ${k.name}（${k.count} 题，kpId=${k.id}）${k.hint ? ' — ' + k.hint.slice(0, 80) : ''}`)
        }
      }
    }
  }
  process.exit(0)
}

if (!args.query && !args.kp) {
  console.log(HELP)
  process.exit(0)
}

const kpMatcher = resolveKpFilter(bank, args.kp, paper)
const candidates = filterCandidates(bank, args, paper, kpMatcher)
const candidateIds = new Set(candidates.map((q) => q.id))
let results = []

if (args.query) {
  const index = buildIndex(bank)
  const qTokens = tokenize(args.query)
  if (!qTokens.length) fail('查询文本为空或无法分词，请检查题目内容')
  const qVec = queryVector(index, qTokens)
  const qCompact = compact(args.query)
  const qUnique = new Set(qTokens)
  const scored = []
  const seenQids = new Set()
  for (let i = 0; i < bank.questions.length; i++) {
    const q = bank.questions[i]
    if (!candidateIds.has(q.id)) continue
    if (paper && q.paper !== paper) continue
    if (seenQids.has(q.id)) continue // 同题多卷只算一条（同 id），卷别·题号在输出里全部列出
    seenQids.add(q.id)
    const doc = index.docs[i]
    const score = bm25Score(index, doc, qVec.tf)
    if (score <= 0) continue
    const cos = cosine(qVec.vec, weightedVector(index, doc.tf))
    // 原题/高度重合判定：题干包含关系，或 query 覆盖了题干绝大多数词
    const stemCompact = compact(q.stem)
    let likelyOriginal = false
    if (qCompact.length >= 12 && stemCompact.length >= 12) {
      if (qCompact.includes(stemCompact) || stemCompact.includes(qCompact)) likelyOriginal = true
    }
    if (!likelyOriginal && doc.tf.size >= 6) {
      let hit = 0
      for (const t of doc.tf.keys()) if (qUnique.has(t)) hit++
      if (hit / doc.tf.size >= 0.85) likelyOriginal = true
    }
    scored.push({ q, score, similarity: cos, likelyOriginal })
  }
  scored.sort((a, b) => b.score - a.score || b.similarity - a.similarity)
  results = scored.slice(0, args.top)
} else {
  // 只给考点：按年份倒序取题（同考点内系统抽样，跨年份尽量分散）
  const inKp = candidates.slice().sort((a, b) => b.year - a.year || a.no - b.no)
  const picked = []
  const usedStems = new Set()
  const usedIds = new Set()
  for (const q of inKp) {
    const key = compact(q.stem)
    if (usedStems.has(key) || usedIds.has(q.id)) continue
    usedStems.add(key)
    usedIds.add(q.id)
    picked.push({ q, score: 0, similarity: 0, likelyOriginal: false })
    if (picked.length >= args.top) break
  }
  results = picked
}

if (args.json) {
  console.log(JSON.stringify({
    query: args.query || null,
    paper: paper || null,
    kp: args.kp || null,
    range: [args.from, args.to],
    count: results.length,
    results: results.map((r) => ({
      id: r.q.id, year: r.q.year, paper: r.q.paper, no: r.q.no, type: r.q.type, score: r.q.score,
      occurrences: occurrencesOf(bank, r.q).map((o) => ({ year: o.year, paper: o.paper, no: o.no, score: o.score })),
      papers: occurrencesOf(bank, r.q).map((o) => o.paper),
      cite: citeQuestion(bank, r.q),
      subject: r.q.subject, chapter: r.q.chapter, kp: r.q.kp, kpId: r.q.kpId,
      stem: r.q.stemTex || r.q.stem, options: Object.keys(r.q.optionsTex || {}).length ? r.q.optionsTex : r.q.options,
      answer: r.q.answerTex || r.q.answer, solution: r.q.solutionTex || r.q.solution,
      pending: r.q.pending, similarity: Number(r.similarity.toFixed(4)), bm25: Number(r.score.toFixed(3)),
      likelyOriginal: r.likelyOriginal,
    })),
  }, null, 2))
  process.exit(0)
}

const filterDesc = [
  paper || '数一/数二/数三',
  `${args.from}–${args.to}`,
  args.kp ? `考点包含「${args.kp}」` : null,
].filter(Boolean).join(' / ')
console.log(`# 真题检索结果（top ${results.length}，筛选：${filterDesc}）`)
if (!results.length) {
  console.log('\n没有命中任何真题。可能原因：题目超纲、筛选条件太窄，或文本太短。可去掉 --kp 或检查题目文本后重试。')
  process.exit(0)
}
console.log('')
results.forEach((r, i) => {
  console.log(formatQuestion(r.q, i + 1, { similarity: r.similarity, likelyOriginal: r.likelyOriginal, full: args.full, occurrences: occurrencesOf(bank, r.q) }))
  console.log('')
})

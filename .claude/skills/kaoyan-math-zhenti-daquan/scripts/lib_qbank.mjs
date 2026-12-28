#!/usr/bin/env node
/**
 * 考研数学第二大脑 · 学习系统共享库（Node 18+，零第三方依赖）
 *
 * 供 study.mjs / exam.mjs 复用：题库加载、状态文件读写、答题记录、掌握度与间隔重复。
 */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = path.dirname(fileURLToPath(import.meta.url))
export const SKILL_ROOT = path.resolve(HERE, '..')
export const DATA_PATH = path.join(SKILL_ROOT, 'data', 'qbank.json')

export const PAPERS = ['数学一', '数学二', '数学三']
export const PAPER_ALIAS = {
  1: '数学一', 2: '数学二', 3: '数学三',
  '一': '数学一', '二': '数学二', '三': '数学三',
  数一: '数学一', 数二: '数学二', 数三: '数学三',
}
export const REVIEW_INTERVALS = [1, 3, 7, 15, 30, 60]

/** 打印错误并退出（退出码 2 = 参数/输入错误）。 */
export function fail(message, code = 2) {
  console.error('错误：' + message)
  process.exit(code)
}

/** 标准化卷别；无法识别返回 null。 */
export function normalizePaper(value) {
  if (value === undefined || value === null || value === '') return null
  const s = String(value).trim()
  if (PAPERS.includes(s)) return s
  return PAPER_ALIAS[s] || null
}

/** 懒加载题库（缓存）。 */
let bankCache = null
export function loadBank() {
  if (bankCache) return bankCache
  if (!fs.existsSync(DATA_PATH)) fail(`找不到题库文件：${DATA_PATH}`, 1)
  try {
    bankCache = JSON.parse(fs.readFileSync(DATA_PATH, 'utf8'))
  } catch (error) {
    fail(`题库解析失败：${error.message}`, 1)
  }
  if (!Array.isArray(bankCache.questions) || !Array.isArray(bankCache.kps)) {
    fail('题库结构异常：缺少 questions 或 kps', 1)
  }
  return bankCache
}

/** 过滤掉 2027 待补答案的题。 */
export function validQuestions(bank, includePending = false) {
  return includePending ? bank.questions : bank.questions.filter((q) => !q.pending)
}

/** 按 id 取题（id 为数字或字符串）。 */
export function findQuestion(bank, id) {
  const n = Number(id)
  if (!Number.isInteger(n)) fail(`题目 id 不合法：${id}`)
  const q = bank.questions.find((item) => item.id === n)
  if (!q) fail(`题库中没有 id=${n} 的题目`)
  return q
}

/* ---------------- 同题多卷：同一道真题可能同时出现在数一/数二/数三多套试卷 ---------------- */

const occurrenceCache = new WeakMap()

/**
 * 按题目 id 聚合全部出场：id → [{ year, paper, no, type, score }]（按 数学一 → 数学二 → 数学三 排序）。
 * 题库里同一道题在每套出了它的试卷各有一条记录（同 id、同年份、同题干，题号/分值可能不同），
 * 引用真题时要把所有卷别·题号都写上，不能只写一条。
 */
export function occurrenceIndex(bank) {
  const hit = occurrenceCache.get(bank)
  if (hit) return hit
  const map = new Map()
  for (const q of bank.questions) {
    const entry = { year: q.year, paper: q.paper, no: q.no, type: q.type, score: q.score }
    const list = map.get(q.id)
    if (list) list.push(entry)
    else map.set(q.id, [entry])
  }
  for (const list of map.values()) {
    list.sort((a, b) => PAPERS.indexOf(a.paper) - PAPERS.indexOf(b.paper) || a.no - b.no)
  }
  occurrenceCache.set(bank, map)
  return map
}

/** 这道真题的全部出场（同 id 的所有卷别·题号）；单卷题返回只含自身的一条。 */
export function occurrencesOf(bank, q) {
  return occurrenceIndex(bank).get(q.id) || [{ year: q.year, paper: q.paper, no: q.no, type: q.type, score: q.score }]
}

/** 全部卷别·题号：多卷 `数学一 第 19 题 / 数学二 第 21 题 / 数学三 第 19 题`；单卷 `数学二 第 1 题`。 */
export function papersAndNos(bank, q) {
  return occurrencesOf(bank, q).map((o) => `${o.paper} 第 ${o.no} 题`).join(' / ')
}

/** 真题出处（年份 + 全部卷别·题号）：`2018 年 · 数学一 第 19 题 / 数学二 第 21 题 / 数学三 第 19 题`。 */
export function citeQuestion(bank, q) {
  return `${q.year} 年 · ${papersAndNos(bank, q)}`
}

/** 表格式紧凑出处：`2018·数学一第19题/数学二第21题/数学三第19题`（年份只写一次）。 */
export function citeQuestionCompact(bank, q) {
  const nos = occurrencesOf(bank, q).map((o) => `${o.paper}第${o.no}题`).join('/')
  return `${q.year}·${nos}`
}

/** 同 id 去重：多卷重复的题只留一条；preferPaper 指定时优先保留该卷那条。 */
export function dedupeById(bank, list, preferPaper = null) {
  const byId = new Map()
  for (const q of list) {
    const cur = byId.get(q.id)
    if (!cur || (preferPaper && q.paper === preferPaper && cur.paper !== preferPaper)) byId.set(q.id, q)
  }
  return [...byId.values()]
}

/** 通用参数解析：value 为需要取值的选项，flags 为布尔开关；返回 camelCase 键。 */
export function parseArgs(argv, { value = [], flags = [] } = {}) {
  const valueSet = new Set(value)
  const flagSet = new Set(flags)
  const out = { _: [] }
  const toKey = (a) => a.slice(2).replace(/-([a-z])/g, (_, c) => c.toUpperCase())
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (valueSet.has(a)) {
      const v = argv[++i]
      if (v === undefined) fail(`参数 ${a} 缺少值`)
      out[toKey(a)] = v
    } else if (flagSet.has(a)) {
      out[toKey(a)] = true
    } else if (a === '--help' || a === '-h') {
      out.help = true
    } else if (a.startsWith('--')) {
      fail(`未知参数: ${a}`)
    } else {
      out._.push(a)
    }
  }
  return out
}

/** 整数参数校验。 */
export function intArg(value, name, { min = 0, max = Number.MAX_SAFE_INTEGER, fallback } = {}) {
  if (value === undefined) return fallback
  const n = Number(value)
  if (!Number.isInteger(n) || n < min || n > max) fail(`--${name} 需为 ${min}–${max} 的整数`)
  return n
}

/** 默认状态文件：$KAOYAN_STATE 或 ~/.kaoyan-math-study/state.json。 */
export function defaultStatePath() {
  if (process.env.KAOYAN_STATE) return path.resolve(process.env.KAOYAN_STATE)
  return path.join(os.homedir(), '.kaoyan-math-study', 'state.json')
}

export function resolveStatePath(args) {
  return args.state ? path.resolve(args.state) : defaultStatePath()
}

const EMPTY_STATE = Object.freeze({
  version: 2,
  profile: null,
  attempts: [],
  reviews: {},
  focus: [],
  exams: [],
  formulas: {},
  cards: [],
  favs: { 数学一: [], 数学二: [], 数学三: [] },
  wrongBook: { 数学一: [], 数学二: [], 数学三: [] },
})

/** 读取状态文件；不存在时返回空状态（不落盘）。 */
export function loadState(statePath) {
  if (!fs.existsSync(statePath)) return structuredClone(EMPTY_STATE)
  let raw
  try {
    raw = JSON.parse(fs.readFileSync(statePath, 'utf8'))
  } catch (error) {
    fail(`状态文件解析失败：${statePath}（${error.message}）。可备份后删除重建。`, 1)
  }
  if (!raw || typeof raw !== 'object') fail(`状态文件格式异常：${statePath}`, 1)
  return {
    version: raw.version || 2,
    profile: raw.profile || null,
    attempts: Array.isArray(raw.attempts) ? raw.attempts : [],
    reviews: raw.reviews && typeof raw.reviews === 'object' ? raw.reviews : {},
    focus: Array.isArray(raw.focus) ? raw.focus : [],
    exams: Array.isArray(raw.exams) ? raw.exams : [],
    formulas: raw.formulas && typeof raw.formulas === 'object' ? raw.formulas : {},
    cards: Array.isArray(raw.cards) ? raw.cards : [],
    favs: normalizePaperMap(raw.favs),
    wrongBook: normalizePaperMap(raw.wrongBook),
  }
}

/** 收藏 / 错题本按卷存放的 id 列表，做脏数据兜底。 */
function normalizePaperMap(raw) {
  const out = { 数学一: [], 数学二: [], 数学三: [] }
  if (!raw || typeof raw !== 'object') return out
  for (const p of PAPERS) {
    if (Array.isArray(raw[p])) out[p] = [...new Set(raw[p].map(Number).filter(Number.isInteger))]
  }
  return out
}

/** 原子写状态文件（先写临时文件再 rename）。 */
export function saveState(statePath, state) {
  fs.mkdirSync(path.dirname(statePath), { recursive: true })
  const tmp = `${statePath}.tmp-${process.pid}`
  fs.writeFileSync(tmp, JSON.stringify(state, null, 2) + '\n', 'utf8')
  fs.renameSync(tmp, statePath)
}

export function nowTs() {
  return Date.now()
}

/** 本地日期字符串 YYYY-MM-DD。 */
export function dateStr(ts = Date.now()) {
  const d = new Date(ts)
  const pad = (n) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}

export function dayDiff(fromTs, toTs) {
  return Math.floor((toTs - fromTs) / 86400000)
}

/** 考点唯一键：同 id 在不同卷种下是独立条目。 */
export function kpKey(paper, kpId) {
  return `${paper}|${kpId}`
}

/** 归一化填空题/判断题答案，用于宽松比对。 */
export function normalizeAnswer(raw) {
  let s = String(raw ?? '').trim()
  s = s.replace(/[$]/g, '')
  s = s.replace(/\\left|\\right/g, '')
  s = s.replace(/\\,|\\;|\\!|\\quad|\\qquad/g, '')
  s = s.replace(/\\frac\s*\{([^{}]*)\}\s*\{([^{}]*)\}/g, '($1)/($2)')
  s = s.replace(/\\sqrt\s*\{([^{}]*)\}/g, '√($1)')
  s = s.replace(/[{}]/g, '')
  s = s.replace(/−/g, '-').replace(/[－]/g, '-')
  s = s.replace(/[。.,，；;！!？?、]+$/g, '')
  s = s.replace(/\s+/g, '')
  return s.toLowerCase()
}

/**
 * 自动判分客观题（选择题 / 填空题 / 判断题）。
 * 返回 { objective: true, correct, expected } 或 { objective: false }（解答题/证明题）。
 */
export function gradeObjective(q, userAnswer) {
  if (q.type === '选择题') {
    const m = String(userAnswer || '').toUpperCase().match(/[A-D]/)
    const expected = String(q.answer || '').toUpperCase().trim()
    if (!m || !expected) return { objective: true, correct: null, expected: q.answer }
    return { objective: true, correct: m[0] === expected, expected }
  }
  if (q.type === '判断题') {
    const norm = (s) => {
      const t = String(s || '').trim()
      if (/^(正确|对|√|true|t|yes|y)$/i.test(t)) return '正确'
      if (/^(错误|错|×|x|false|f|no|n)$/i.test(t)) return '错误'
      return t
    }
    return { objective: true, correct: norm(userAnswer) === norm(q.answer), expected: q.answer }
  }
  if (q.type === '填空题') {
    const user = normalizeAnswer(userAnswer)
    const expectedPlain = normalizeAnswer(q.answer)
    const expectedTex = normalizeAnswer(q.answerTex)
    if (!user) return { objective: true, correct: null, expected: q.answerTex || q.answer }
    const ok = user === expectedPlain || user === expectedTex
    return { objective: true, correct: ok, expected: q.answerTex || q.answer }
  }
  return { objective: false, expected: q.answerTex || q.answer }
}

/**
 * 记录一次作答，返回新的 state（不修改原对象）。
 * attempt: { q, correct, minutes, mode, answer, confidence, ts }
 */
export function withAttempt(state, attempt) {
  const ts = attempt.ts || nowTs()
  const q = attempt.q
  const record = {
    ts,
    date: dateStr(ts),
    qid: q.id,
    paper: q.paper,
    year: q.year,
    no: q.no,
    type: q.type,
    score: q.score,
    kpId: q.kpId,
    kp: q.kp,
    subject: q.subject,
    chapter: q.chapter,
    mode: attempt.mode || 'practice',
    answer: attempt.answer ?? null,
    correct: attempt.correct === true,
    minutes: Number.isFinite(attempt.minutes) ? attempt.minutes : null,
    confidence: attempt.confidence || null,
    mastery: Number.isFinite(attempt.mastery) ? attempt.mastery : null,
  }
  const key = String(q.id)
  const prevReview = state.reviews[key] || { streak: 0 }
  const streak = record.correct ? (prevReview.streak || 0) + 1 : 0
  const intervalDays = REVIEW_INTERVALS[Math.min(Math.max(streak - 1, 0), REVIEW_INTERVALS.length - 1)]
  const due = dateStr(ts + intervalDays * 86400000)
  return {
    ...state,
    attempts: [...state.attempts, record],
    reviews: { ...state.reviews, [key]: { streak, due, last: ts, intervalDays } },
  }
}

/** 按最近一次作答判断“错题”。 */
export function wrongQuestions(state, paper) {
  const lastByQid = new Map()
  for (const a of state.attempts) lastByQid.set(a.qid, a)
  const out = []
  for (const [qid, a] of lastByQid) {
    if (a.correct) continue
    if (paper && a.paper !== paper) continue
    out.push({ qid, last: a })
  }
  return out.sort((x, y) => y.last.ts - x.last.ts)
}

/** 计算某卷各考点的掌握度（0–1，null=未测）。错题权重更高，越近权重越大。 */
export function computeMastery(state, bank, paper) {
  const HALF_LIFE_DAYS = 21
  const now = nowTs()
  const acc = new Map()
  for (const a of state.attempts) {
    if (paper && a.paper !== paper) continue
    const key = kpKey(a.paper, a.kpId)
    if (!acc.has(key)) acc.set(key, { weight: 0, hit: 0, attempts: 0, last: 0, paper: a.paper, kpId: a.kpId, kp: a.kp, subject: a.subject, chapter: a.chapter })
    const item = acc.get(key)
    const days = Math.max(0, dayDiff(a.ts, now))
    const w = Math.pow(0.5, days / HALF_LIFE_DAYS)
    item.weight += w
    item.hit += w * (a.correct ? 1 : 0)
    item.attempts += 1
    item.last = Math.max(item.last, a.ts)
  }
  const out = new Map()
  for (const kp of bank.kps) {
    if (paper && kp.paper !== paper) continue
    const key = kpKey(kp.paper, kp.id)
    const item = acc.get(key)
    const prior = 0.5
    const mastery = item ? (item.hit + prior) / (item.weight + 1) : null
    out.set(key, {
      key,
      kpId: kp.id,
      kp: kp.name,
      paper: kp.paper,
      subject: kp.subject,
      chapter: kp.chapter,
      hint: kp.hint || '',
      questionCount: kp.count || 0,
      attempts: item ? item.attempts : 0,
      accuracy: item && item.weight > 0 ? item.hit / item.weight : null,
      mastery,
      last: item ? item.last : null,
    })
  }
  return out
}

/** 掌握度分级中文标签。 */
export function masteryLabel(mastery, attempts) {
  if (mastery === null || mastery === undefined || attempts === 0) return '未测'
  if (mastery < 0.5) return '薄弱'
  if (mastery < 0.75) return '一般'
  return '较好'
}

/** 按章节聚合掌握度。 */
export function chapterStats(state, bank, paper) {
  const kps = computeMastery(state, bank, paper)
  const chapters = new Map()
  for (const kp of kps.values()) {
    const key = `${kp.subject}|${kp.chapter}`
    if (!chapters.has(key)) chapters.set(key, { subject: kp.subject, chapter: kp.chapter, kps: [], attempts: 0, weighted: 0, weight: 0 })
    const c = chapters.get(key)
    c.kps.push(kp)
    if (kp.mastery !== null) {
      const w = kp.attempts + 0.5
      c.weighted += kp.mastery * w
      c.weight += w
      c.attempts += kp.attempts
    }
  }
  return [...chapters.values()].map((c) => ({
    subject: c.subject,
    chapter: c.chapter,
    kpCount: c.kps.length,
    attempts: c.attempts,
    mastery: c.weight > 0 ? c.weighted / c.weight : null,
    weakKps: c.kps.filter((k) => k.mastery !== null && k.mastery < 0.5).map((k) => k.kp),
  }))
}

/** 当天到期复习题 id 列表（含逾期）。 */
export function dueQuestionIds(state, today = dateStr()) {
  return Object.entries(state.reviews)
    .filter(([, r]) => r && r.due && r.due <= today)
    .map(([qid, r]) => ({ qid: Number(qid), due: r.due, streak: r.streak || 0 }))
    .sort((a, b) => (a.due < b.due ? -1 : a.due > b.due ? 1 : 0))
}

/** 确定性伪随机数（Mulberry32），用于可复现组卷。 */
export function seededRandom(seed = 1) {
  let a = seed >>> 0
  return () => {
    a |= 0
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

export function shuffleWithRng(list, rng) {
  const arr = list.slice()
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1))
    ;[arr[i], arr[j]] = [arr[j], arr[i]]
  }
  return arr
}

/** 试卷题目显示文本：题干 + 选项。 */
export function questionText(q, { withAnswer = false, tex = true } = {}) {
  const lines = []
  const stem = tex ? (q.stemTex || q.stem) : q.stem
  lines.push(stem)
  const options = tex && Object.keys(q.optionsTex || {}).length ? q.optionsTex : q.options
  if (options && typeof options === 'object' && Object.keys(options).length) {
    for (const key of Object.keys(options).sort()) lines.push(`${key}. ${options[key]}`)
  }
  if (withAnswer) {
    lines.push(`> 答案：${(tex && q.answerTex) || q.answer}`)
    lines.push(`> 解析：${(tex && q.solutionTex) || q.solution || '（暂无）'}`)
  }
  return lines.join('\n')
}

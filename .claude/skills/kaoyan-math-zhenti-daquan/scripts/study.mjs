#!/usr/bin/env node
/**
 * 考研数学第二大脑 · 学习系统 CLI（诊断 / 自适应刷题 / 目标规划 / 掌握度 / 周报 / 图谱 / 专注打卡）
 *
 * 数据：data/qbank.json（真题库）+ ~/.kaoyan-math-study/state.json（作答记录，可用 --state 或 $KAOYAN_STATE 覆盖）
 * 用法：node scripts/study.mjs <command> [options]
 */
import { pathToFileURL } from 'node:url'
import fs from 'node:fs'
import {
  loadBank, validQuestions, findQuestion, parseArgs, intArg, resolveStatePath,
  loadState, saveState, nowTs, dateStr, dayDiff, gradeObjective, withAttempt,
  wrongQuestions, computeMastery, masteryLabel, chapterStats, dueQuestionIds,
  seededRandom, shuffleWithRng, normalizePaper, fail, kpKey, questionText,
  citeQuestion, citeQuestionCompact,
} from './lib_qbank.mjs'
import { kpById, heatOf } from './lib_extra.mjs'

const HELP = `考研数学第二大脑 · 学习系统（Node 18+，零依赖）

通用参数：--state <文件>（默认 ~/.kaoyan-math-study/state.json 或 $KAOYAN_STATE）、--json

  init        --paper 数学二 [--target 120] [--exam-date 2026-12-20]
  diagnostic  --paper 数学二 [--n 12] [--seed 1]         摸底测评卷（按近年章节分值分层抽题，不含答案）
  next        --paper 数学二 [--n 8] [--kp 考点] [--mode practice]
                                                          自适应选题：到期复习 → 薄弱考点 → 补充新题
  grade       --qid 123 --answer "D" [--correct true|false] [--minutes 4] [--mode practice] [--record]
                                                          客观题自动判分；解答题用 --correct 标注模型/自评结论
  record      --qid 123 --correct true|false [--answer ..] [--minutes 5] [--mode practice]
              或 --qid 123 --mastery 1.0|0.6|0.2|0.0   四档行为掌握度（独立做出/提示后做出/看答案才懂/还是不会）
                                                          只记录作答（用于步骤批改、变式题等）
  due         [--paper 数学二] [--limit 20]              今日到期复习清单（间隔 1/3/7/15/30/60 天）
  diagnose    --paper 数学二                               掌握度 × 考频的诊断排行（优先级 = 近六年考频 × (1-掌握度)），定位最该补的考点
  mastery     --paper 数学二                               章节掌握度热力表 + 薄弱考点
  plan        --paper 数学二 --target 120 --exam-date 2026-12-20 [--hours-per-week 15]
                                                          目标分拆解 + 章节得分目标 + 周计划
  report      [--days 7] [--paper 数学二]                学习周报：正确率、用时、薄弱点、连续打卡
  graph       --paper 数学二 [--format mermaid|json|text] 章节—考点知识图谱
  focus       --minutes 25 [--note "复盘错题"]           记录一次专注学习（番茄钟/打卡）
  exam / grade-exam 见 node scripts/exam.mjs --help（智能组卷 / 模考阅卷 / 错题重考）

状态与记录均为本地 JSON，不上传任何数据。`

/* ---------------- 各子命令 ---------------- */

function cmdInit(args) {
  const statePath = resolveStatePath(args)
  const state = loadState(statePath)
  const bank = loadBank()
  const paper = normalizePaper(args.paper) || (state.profile && state.profile.paper)
  if (!paper) fail('缺少 --paper（数学一 / 数学二 / 数学三）')
  const target = intArg(args.target, 'target', { min: 0, max: 150, fallback: state.profile?.target ?? 110 })
  const examDate = args.examDate || state.profile?.examDate || '2026-12-20'
  if (!/^\d{4}-\d{2}-\d{2}$/.test(examDate) || Number.isNaN(Date.parse(examDate))) fail('--exam-date 需为 YYYY-MM-DD')
  const profile = { paper, target, examDate, updatedAt: nowTs() }
  saveState(statePath, { ...state, profile })
  const kpCount = bank.kps.filter((k) => k.paper === paper).length
  console.log(`已保存学习档案（${statePath}）：卷别 ${paper}，目标 ${target} 分，考试日期 ${examDate}，大纲考点 ${kpCount} 个。`)
  const daysLeft = Math.ceil((Date.parse(examDate) - Date.now()) / 86400000)
  if (daysLeft <= 0) console.log('注意：考试日期不晚于今天，请用 --exam-date 改为下一次考试日期。')
  else console.log(`距考试还有 ${daysLeft} 天（约 ${Math.ceil(daysLeft / 7)} 周）。`)
}

export function defaultScore(q) {
  if (Number.isFinite(q.score) && q.score > 0) return q.score
  return q.type === '选择题' || q.type === '填空题' ? 5 : 10
}

/** 近年各章节分值权重（默认最近 5 年），用于摸底抽题与目标拆解。 */
export function chapterWeights(bank, paper, years = [2022, 2023, 2024, 2025, 2026]) {
  const pool = validQuestions(bank).filter((q) => q.paper === paper && years.includes(q.year))
  const source = pool.length ? pool : validQuestions(bank).filter((q) => q.paper === paper)
  const map = new Map()
  for (const q of source) {
    const key = `${q.subject}|${q.chapter}`
    if (!map.has(key)) map.set(key, { subject: q.subject, chapter: q.chapter, weight: 0, count: 0 })
    const item = map.get(key)
    item.weight += defaultScore(q)
    item.count += 1
  }
  const total = [...map.values()].reduce((s, x) => s + x.weight, 0) || 1
  return [...map.values()].map((x) => ({ ...x, share: x.weight / total }))
}

/** 按最大余数法把 n 个名额按权重分配到各章节。 */
function allocateSlots(items, n) {
  const total = items.reduce((s, x) => s + x.share, 0) || 1
  const base = items.map((x) => {
    const raw = (x.share / total) * n
    return { ...x, slots: Math.floor(raw), rem: raw - Math.floor(raw) }
  })
  let left = n - base.reduce((s, x) => s + x.slots, 0)
  const order = base.slice().sort((a, b) => b.rem - a.rem)
  for (let i = 0; left > 0 && i < order.length; i++, left--) order[i].slots += 1
  return base
}

function pickQuestionsForChapter(pool, slots, rng, usedKps) {
  const picked = []
  const byKp = new Map()
  for (const q of pool) {
    if (!byKp.has(q.kpId)) byKp.set(q.kpId, [])
    byKp.get(q.kpId).push(q)
  }
  const kps = shuffleWithRng([...byKp.keys()], rng)
  // 优先未用过的考点
  kps.sort((a, b) => Number(usedKps.has(a)) - Number(usedKps.has(b)))
  for (const kpId of kps) {
    if (picked.length >= slots) break
    const list = shuffleWithRng(byKp.get(kpId), rng).sort((a, b) => b.year - a.year)
    const q = list[0]
    picked.push(q)
    usedKps.add(kpId)
  }
  for (const kpId of kps) {
    if (picked.length >= slots) break
    const already = new Set(picked.map((p) => p.id))
    const q = shuffleWithRng(byKp.get(kpId), rng).find((x) => !already.has(x.id))
    if (q) picked.push(q)
  }
  return picked
}

function cmdDiagnostic(args) {
  const statePath = resolveStatePath(args)
  const state = loadState(statePath)
  const bank = loadBank()
  const paper = normalizePaper(args.paper) || state.profile?.paper
  if (!paper) fail('缺少 --paper（数学一 / 数学二 / 数学三）')
  const n = intArg(args.n, 'n', { min: 4, max: 30, fallback: 12 })
  const seed = intArg(args.seed, 'seed', { min: 1, max: 999999, fallback: 1 })
  const rng = seededRandom(seed)
  const weights = chapterWeights(bank, paper).sort((a, b) => b.share - a.share)
  if (!weights.length) fail(`题库中没有 ${paper} 的题目`)
  const slots = allocateSlots(weights, n)
  const recentPool = validQuestions(bank).filter((q) => q.paper === paper && q.year >= 2000)
  const pool = recentPool.length >= n ? recentPool : validQuestions(bank).filter((q) => q.paper === paper)
  const usedKps = new Set()
  const picked = []
  for (const item of slots) {
    if (item.slots <= 0) continue
    const chapterPool = pool.filter((q) => q.subject === item.subject && q.chapter === item.chapter)
    picked.push(...pickQuestionsForChapter(chapterPool, item.slots, rng, usedKps))
  }
  // 不足时用全卷其余题补齐
  if (picked.length < n) {
    const ids = new Set(picked.map((q) => q.id))
    const rest = shuffleWithRng(pool.filter((q) => !ids.has(q.id)), rng)
    picked.push(...rest.slice(0, n - picked.length))
  }
  const quiz = picked.slice(0, n)
  // 按题型排序：选择 → 填空 → 解答/证明，更贴近真实试卷
  const order = { 选择题: 1, 填空题: 2, 解答题: 3, 证明题: 3, 判断题: 2 }
  quiz.sort((a, b) => (order[a.type] || 9) - (order[b.type] || 9))

  if (args.json) {
    console.log(JSON.stringify({
      paper, seed, count: quiz.length,
      questions: quiz.map((q, i) => ({ index: i + 1, id: q.id, year: q.year, paper: q.paper, no: q.no, type: q.type, score: defaultScore(q), kp: q.kp, chapter: q.chapter, stem: q.stemTex || q.stem, options: q.optionsTex || q.options })),
    }, null, 2))
    return
  }
  const lines = [
    `# 摸底小测（${paper} · ${quiz.length} 题 · seed ${seed}）`,
    '',
    '> 覆盖近年各章节分值占比，先做题、后对答案。做完把每题作答发给 AI，由它调用 `study.mjs grade --qid <id> --answer ... --record --mode diagnostic` 自动判分并生成掌握度热力图。',
    '',
  ]
  quiz.forEach((q, i) => {
    lines.push(`## 第 ${i + 1} 题（id:${q.id} · ${citeQuestion(loadBank(), q)} · ${q.type} · ${defaultScore(q)} 分 · 考点：${q.kp}）`)
    lines.push('')
    lines.push(questionText(q))
    lines.push('')
  })
  console.log(lines.join('\n'))
}

/** 从状态取最近一次作答时间映射。 */
function lastAttemptByQid(state) {
  const map = new Map()
  for (const a of state.attempts) map.set(a.qid, a)
  return map
}

function cmdNext(args) {
  const statePath = resolveStatePath(args)
  const state = loadState(statePath)
  const bank = loadBank()
  const paper = normalizePaper(args.paper) || state.profile?.paper
  if (!paper) fail('缺少 --paper（数学一 / 数学二 / 数学三）')
  const n = intArg(args.n, 'n', { min: 1, max: 20, fallback: 8 })
  const excludeDays = intArg(args.excludeDays, 'exclude-days', { min: 0, max: 365, fallback: 3 })
  const rng = seededRandom(intArg(args.seed, 'seed', { min: 1, max: 999999, fallback: nowTs() % 100000 + 1 }))
  const pool = validQuestions(bank).filter((q) => q.paper === paper)
  if (!pool.length) fail(`题库中没有 ${paper} 的题目`)
  const kpFilter = args.kp ? String(args.kp).trim() : null
  const matchKp = (q) => !kpFilter || q.kp.includes(kpFilter) || q.kpId === kpFilter
  const filtered = pool.filter(matchKp)
  if (!filtered.length) fail(`没有匹配考点「${kpFilter}」的题目；用 find_similar.mjs --list-kps --paper ${paper} 查准确考点名`)

  const lastMap = lastAttemptByQid(state)
  const now = nowTs()
  const recentlySeen = (q) => {
    const a = lastMap.get(q.id)
    return a && dayDiff(a.ts, now) < excludeDays
  }
  const picked = []
  const selectedIds = new Set()
  const add = (q, reason) => {
    if (picked.length >= n || selectedIds.has(q.id)) return
    selectedIds.add(q.id)
    picked.push({ q, reason })
  }

  // 1) 到期复习
  if (!kpFilter) {
    const due = dueQuestionIds(state).map((d) => d.qid)
    for (const qid of due) {
      const q = pool.find((x) => x.id === qid)
      if (q) add(q, '到期复习（间隔重复）')
      if (picked.length >= n) break
    }
  }

  // 2) 薄弱考点（按掌握度从低到高；未测考点按 0.55 排在已测薄弱之后）
  const mastery = computeMastery(state, bank, paper)
  const kps = [...mastery.values()]
    .filter((k) => !kpFilter || k.kp.includes(kpFilter) || k.kpId === kpFilter)
    .map((k) => {
      const kpQuestions = filtered.filter((q) => q.kpId === k.kpId)
      return { ...k, kpQuestions, sortKey: k.mastery === null ? 0.55 : k.mastery }
    })
    .filter((k) => k.kpQuestions.length > 0)
    .sort((a, b) => a.sortKey - b.sortKey)
  for (const k of kps) {
    if (picked.length >= n) break
    const fresh = k.kpQuestions.filter((q) => !selectedIds.has(q.id) && !recentlySeen(q))
    const candidates = fresh.length ? fresh : k.kpQuestions.filter((q) => !selectedIds.has(q.id))
    if (!candidates.length) continue
    const q = [...candidates].sort((a, b) => b.year - a.year || a.no - b.no)[0]
    const label = k.mastery === null ? '未测考点' : `掌握度 ${Math.round(k.mastery * 100)}%`
    add(q, `考点薄弱：${k.kp}（${label}）`)
  }

  // 3) 补充新题
  for (const q of shuffleWithRng(filtered.filter((x) => !recentlySeen(x)), rng)) {
    if (picked.length >= n) break
    add(q, `补充练习：${q.kp}`)
  }
  for (const q of shuffleWithRng(filtered, rng)) {
    if (picked.length >= n) break
    add(q, `补充练习：${q.kp}`)
  }

  if (args.json) {
    console.log(JSON.stringify({
      paper, count: picked.length,
      questions: picked.map(({ q, reason }, i) => ({
        index: i + 1, id: q.id, year: q.year, paper: q.paper, no: q.no, type: q.type, score: defaultScore(q),
        kp: q.kp, kpId: q.kpId, chapter: q.chapter, reason,
        stem: q.stemTex || q.stem, options: q.optionsTex || q.options,
      })),
    }, null, 2))
    return
  }
  const lines = [`# 今日刷题清单（${paper} · ${picked.length} 题）`, '', '> 先自己作答，再把每题作答结果用 `study.mjs grade --qid <id> --answer ... --record` 判分记录。答案与解析在每题下方折叠区。', '']
  picked.forEach(({ q, reason }, i) => {
    lines.push(`## 第 ${i + 1} 题（id:${q.id} · ${citeQuestion(loadBank(), q)} · ${q.type} · ${defaultScore(q)} 分）`)
    lines.push(`- 考点：${q.kp} ｜ 选题理由：${reason}`)
    lines.push('')
    lines.push(questionText(q))
    lines.push('')
    lines.push(`<details><summary>答案与解析（做完再看）</summary>`)
    lines.push('')
    lines.push(`**答案：** ${q.answerTex || q.answer || '见解析'}`)
    lines.push('')
    lines.push(q.solutionTex || q.solution || '（暂无解析）')
    lines.push('')
    lines.push('</details>')
    lines.push('')
  })
  console.log(lines.join('\n'))
}

const MASTERY_LEVELS = [1.0, 0.6, 0.2, 0.0]

function recordAttemptFromArgs(state, q, args, autoCorrect) {
  let correct
  let mastery = null
  if (args.mastery !== undefined) {
    const m = Number(args.mastery)
    if (!MASTERY_LEVELS.includes(m)) fail('--mastery 需为 1.0 / 0.6 / 0.2 / 0.0（独立做出 / 提示后做出 / 看答案才懂 / 还是不会）')
    mastery = m
    correct = m >= 0.6
  }
  if (args.correct !== undefined) {
    if (!['true', 'false', '1', '0', 'yes', 'no'].includes(String(args.correct).toLowerCase())) fail('--correct 需为 true 或 false')
    correct = ['true', '1', 'yes'].includes(String(args.correct).toLowerCase())
  } else if (autoCorrect !== undefined && autoCorrect !== null) {
    correct = autoCorrect
  } else if (mastery === null) {
    fail('需要 --correct true|false 或 --mastery 1.0|0.6|0.2|0.0（或客观题提供 --answer 自动判分）')
  }
  if (mastery !== null && args.correct !== undefined) correct = mastery >= 0.6
  const minutes = args.minutes === undefined ? null : Number(args.minutes)
  if (minutes !== null && (!Number.isFinite(minutes) || minutes < 0 || minutes > 600)) fail('--minutes 需为 0–600 的数字')
  const mode = args.mode || 'practice'
  const next = withAttempt(state, {
    q, correct, minutes, mode,
    answer: args.answer ?? null,
    confidence: args.confidence || null,
    mastery,
  })
  saveState(resolveStatePath(args), next)
  return { correct, mode, review: next.reviews[String(q.id)] }
}

function printGrading(q, result, record) {
  console.log(`## 判分结果`)
  console.log(`- 题目：id:${q.id} · ${citeQuestion(loadBank(), q)} · ${q.type} · 考点：${q.kp}`)
  if (result.objective) {
    console.log(`- 自动判分：${result.correct === null ? '无法判定（答案为空或格式异常，请人工确认）' : result.correct ? '✅ 正确' : '❌ 错误'}`)
  } else {
    console.log(`- 主观题：由模型按步骤给分（参考得分点见解析）`)
  }
  console.log(`- 正确答案：${q.answerTex || q.answer || '见解析'}`)
  console.log('')
  console.log('### 解析')
  console.log(q.solutionTex || q.solution || '（暂无解析）')
  if (record) {
    console.log('')
    console.log(`- 已记录：${record.correct ? '正确' : '错误'}（${record.mode}），下次复习：${record.review.due}（连续答对 ${record.review.streak} 次）`)
  }
}

function cmdGrade(args) {
  const bank = loadBank()
  if (!args.qid) fail('缺少 --qid')
  const q = findQuestion(bank, args.qid)
  const result = gradeObjective(q, args.answer)
  let autoCorrect = result.objective ? result.correct : null
  // 允许 --correct 覆盖（例如填空题等价写法、主观题步骤给分）
  const statePath = resolveStatePath(args)
  let record = null
  if (args.record) {
    const state = loadState(statePath)
    record = recordAttemptFromArgs(state, q, args, autoCorrect)
    autoCorrect = record.correct
  }
  if (args.json) {
    const stateAfter = args.record ? loadState(statePath) : null
    console.log(JSON.stringify({
      qid: q.id, year: q.year, paper: q.paper, no: q.no, type: q.type, kp: q.kp,
      objective: result.objective, expected: result.expected, correct: autoCorrect,
      answer: q.answer, answerTex: q.answerTex, solution: q.solution, solutionTex: q.solutionTex,
      recorded: record,
      review: stateAfter && stateAfter.reviews[String(q.id)] ? stateAfter.reviews[String(q.id)] : null,
    }, null, 2))
    return
  }
  printGrading(q, { objective: result.objective, correct: autoCorrect }, record)
}

function cmdRecord(args) {
  const bank = loadBank()
  if (!args.qid) fail('缺少 --qid')
  const q = findQuestion(bank, args.qid)
  const state = loadState(resolveStatePath(args))
  const record = recordAttemptFromArgs(state, q, args, null)
  if (args.json) {
    console.log(JSON.stringify({ qid: q.id, ...record }, null, 2))
  } else {
    const masteryText = args.mastery !== undefined ? `掌握度 ${Number(args.mastery)}（${Number(args.mastery) >= 0.6 ? '算掌握' : '未掌握'}），` : ''
  console.log(`已记录 id:${q.id}（${citeQuestion(loadBank(), q)} · ${q.kp}）：${masteryText}${record.correct ? '正确' : '错误'}，下次复习 ${record.review.due}，连续答对 ${record.review.streak} 次。`)
  }
}

function cmdDue(args) {
  const state = loadState(resolveStatePath(args))
  const bank = loadBank()
  const paper = normalizePaper(args.paper) || state.profile?.paper || null
  const limit = intArg(args.limit, 'limit', { min: 1, max: 100, fallback: 20 })
  const due = dueQuestionIds(state)
  const items = []
  for (const d of due) {
    const q = bank.questions.find((x) => x.id === d.qid)
    if (!q || q.pending) continue
    if (paper && q.paper !== paper) continue
    items.push({ q, due: d.due, streak: d.streak })
    if (items.length >= limit) break
  }
  if (args.json) {
    console.log(JSON.stringify({ paper, count: items.length, items: items.map((i) => ({ qid: i.q.id, year: i.q.year, paper: i.q.paper, no: i.q.no, type: i.q.type, kp: i.q.kp, chapter: i.q.chapter, due: i.due, streak: i.streak })) }, null, 2))
    return
  }
  if (!items.length) {
    console.log(`今天没有到期复习题${paper ? `（${paper}）` : ''}。用 study.mjs next --paper ${paper || '数学二'} 开始新练习。`)
    return
  }
  console.log(`# 今日到期复习（${paper || '全卷'} · ${items.length} 题）`)
  console.log('')
  console.log('| # | 题目 | 题型 | 考点 | 到期日 | 连续答对 |')
  console.log('|---|---|---|---|---|---|')
  items.forEach((i, idx) => {
    console.log(`| ${idx + 1} | ${citeQuestionCompact(loadBank(), i.q)} (id:${i.q.id}) | ${i.q.type} | ${i.q.kp} | ${i.due} | ${i.streak} |`)
  })
  console.log('')
  console.log('查出题干/答案：node scripts/find_similar.mjs 或 node scripts/study.mjs grade --qid <id>（判分时输出答案与解析）。')
}

function cmdMastery(args) {
  const state = loadState(resolveStatePath(args))
  const bank = loadBank()
  const paper = normalizePaper(args.paper) || state.profile?.paper
  if (!paper) fail('缺少 --paper（数学一 / 数学二 / 数学三）')
  const chapters = chapterStats(state, bank, paper)
  const kps = [...computeMastery(state, bank, paper).values()]
  const tested = kps.filter((k) => k.mastery !== null)
  const weak = tested.filter((k) => k.mastery < 0.5).sort((a, b) => a.mastery - b.mastery)
  const strong = tested.filter((k) => k.mastery >= 0.75)
  if (args.json) {
    console.log(JSON.stringify({ paper, chapters, weakKps: weak.slice(0, 20), tested: tested.length, totalKps: kps.length }, null, 2))
    return
  }
  const pct = (v) => (v === null || v === undefined ? '  —  ' : `${String(Math.round(v * 100)).padStart(3)}%`)
  console.log(`# ${paper} 掌握度热力图（已测 ${tested.length}/${kps.length} 考点）`)
  console.log('')
  console.log('| 科目 | 章节 | 考点数 | 作答 | 掌握度 | 薄弱考点 |')
  console.log('|---|---|---|---|---|---|')
  for (const c of chapters) {
    const label = c.mastery === null ? '未测' : `${Math.round(c.mastery * 100)}%（${masteryLabel(c.mastery, c.attempts)}）`
    console.log(`| ${c.subject} | ${c.chapter} | ${c.kpCount} | ${c.attempts} | ${label} | ${c.weakKps.slice(0, 3).join('、') || '—'} |`)
  }
  console.log('')
  console.log(`薄弱考点（掌握度 < 50%，共 ${weak.length} 个）：${weak.slice(0, 12).map((k) => `${k.kp}（${Math.round(k.mastery * 100)}%）`).join('、') || '暂无'}`)
  console.log(`已掌握考点（≥ 75%）：${strong.length} 个`)
}

function addDaysStr(date, days) {
  return dateStr(date.getTime() + days * 86400000)
}

function cmdDiagnose(args) {
  const state = loadState(resolveStatePath(args))
  const bank = loadBank()
  const paper = normalizePaper(args.paper) || state.profile?.paper
  if (!paper) fail('缺少 --paper（数学一 / 数学二 / 数学三）')
  const mastery = computeMastery(state, bank, paper)
  const tree = kpById()
  const vol = paper === '数学一' ? '1' : paper === '数学二' ? '2' : '3'
  const rows = []
  for (const kp of mastery.values()) {
    const node = tree.get(kp.kpId)
    const n6 = node ? heatOf(node, vol).n6 : 0
    const m = kp.mastery === null ? 0 : kp.mastery
    const heatScore = Math.min(100, (n6 / 8) * 100)
    rows.push({
      kpId: kp.kpId, kp: kp.kp, subject: kp.subject, chapter: kp.chapter,
      attempts: kp.attempts, mastery: kp.mastery, label: masteryLabel(kp.mastery, kp.attempts),
      n6, heatScore: Math.round(heatScore), priority: Math.round(heatScore * (1 - m)),
      gone: n6 === 0,
    })
  }
  const tested = rows.filter((r) => r.mastery !== null)
  const top = tested.slice().sort((a, b) => b.priority - a.priority).slice(0, 10)
  const untested = rows.filter((r) => r.mastery === null).sort((a, b) => b.n6 - a.n6).slice(0, 10)
  if (args.json) { console.log(JSON.stringify({ paper, tested: tested.length, totalKps: rows.length, top, untested }, null, 2)); return }
  console.log(`# ${paper} 诊断（已测 ${tested.length}/${rows.length} 个考点）`)
  console.log('')
  console.log('优先级 = 近六年考频热度 × (1 − 掌握度)，越高越该先补。')
  console.log('')
  if (top.length) {
    console.log('## 最该补的考点（按优先级）')
    console.log('| 考点 | 章节 | 近六年考频 | 掌握度 | 优先级 | 状态 |')
    console.log('|---|---|---|---|---|---|')
    for (const r of top) console.log(`| ${r.kp} | ${r.chapter} | ${r.n6} 次 | ${r.mastery === null ? '未测' : Math.round(r.mastery * 100) + '%'} | ${r.priority} | ${r.gone ? '近六年未考' : r.label} |`)
    console.log('')
  } else {
    console.log('还没有作答记录：先做一份摸底小测（study.mjs diagnostic --paper ' + paper + '）或用 qbank.mjs intake 记题，再回来看诊断。')
    console.log('')
  }
  if (untested.length) {
    console.log('## 未测但近年常考的考点（优先安排摸底）')
    console.log(untested.map((r) => `${r.kp}（近六年 ${r.n6} 次）`).join('、'))
    console.log('')
  }
  console.log(`下一步：node scripts/study.mjs next --paper ${paper} --n 8（自动按到期/薄弱/新题选）`)
}

function cmdPlan(args) {
  const state = loadState(resolveStatePath(args))
  const bank = loadBank()
  const profile = state.profile || {}
  const paper = normalizePaper(args.paper) || profile.paper
  if (!paper) fail('缺少 --paper（数学一 / 数学二 / 数学三）')
  const target = intArg(args.target, 'target', { min: 0, max: 150, fallback: profile.target ?? 110 })
  const examDate = args.examDate || profile.examDate || '2026-12-20'
  const examTs = Date.parse(examDate)
  if (!/^\d{4}-\d{2}-\d{2}$/.test(examDate) || Number.isNaN(examTs)) fail('--exam-date 需为 YYYY-MM-DD')
  const hoursPerWeek = Number(args.hoursPerWeek ?? 15)
  if (!Number.isFinite(hoursPerWeek) || hoursPerWeek <= 0 || hoursPerWeek > 80) fail('--hours-per-week 需为 0–80 的数字')
  const weights = chapterWeights(bank, paper)
  const mastery = computeMastery(state, bank, paper)
  const byChapter = new Map()
  for (const w of weights) byChapter.set(`${w.subject}|${w.chapter}`, { ...w, mastery: null, kpList: [] })
  for (const kp of mastery.values()) {
    const key = `${kp.subject}|${kp.chapter}`
    if (!byChapter.has(key)) byChapter.set(key, { subject: kp.subject, chapter: kp.chapter, weight: 0, count: 0, share: 0, mastery: null, kpList: [] })
    const c = byChapter.get(key)
    c.kpList.push(kp)
    if (kp.mastery !== null) {
      const w = kp.attempts + 0.5
      c._m = (c._m || 0) + kp.mastery * w
      c._w = (c._w || 0) + w
    }
  }
  const chapters = [...byChapter.values()].map((c) => {
    const m = c._w ? c._m / c._w : null
    const expected = Math.round(target * c.share)
    const gap = expected - Math.round(expected * (m ?? 0.55))
    return { subject: c.subject, chapter: c.chapter, share: c.share, targetScore: expected, mastery: m, gap, weakKps: c.kpList.filter((k) => k.mastery !== null && k.mastery < 0.5).map((k) => k.kp) }
  }).sort((a, b) => b.share - a.share)
  const today = new Date()
  const daysLeft = Math.ceil((examTs - today.getTime()) / 86400000)
  const weeks = Math.max(1, Math.ceil(daysLeft / 7))
  const priority = chapters.slice().sort((a, b) => b.gap - a.gap)
  const plan = {
    paper, target, examDate, daysLeft, weeks, hoursPerWeek,
    chapters,
    weeklyFocus: priority.slice(0, 5).map((c) => ({ chapter: c.chapter, subject: c.subject, targetScore: c.targetScore })),
  }
  if (args.json) {
    console.log(JSON.stringify(plan, null, 2))
    return
  }
  console.log(`# ${paper} 目标 ${target} 分规划（考试日期 ${examDate}）`)
  console.log('')
  if (daysLeft <= 0) console.log(`⚠️ 考试日期已过（${-daysLeft} 天前），请用 --exam-date 指定新的考试日期；以下计划仅作示例。`)
  else console.log(`剩余 ${daysLeft} 天（约 ${weeks} 周），每周建议投入约 ${hoursPerWeek} 小时。`)
  console.log('')
  console.log('| 科目 | 章节 | 近年分值占比 | 目标得分 | 当前掌握度 | 提分空间 |')
  console.log('|---|---|---|---|---|---|')
  for (const c of chapters) {
    console.log(`| ${c.subject} | ${c.chapter} | ${(c.share * 100).toFixed(1)}% | ${c.targetScore} | ${c.mastery === null ? '未测' : Math.round(c.mastery * 100) + '%'} | ${c.gap} |`)
  }
  console.log('')
  console.log('## 提分优先级（按提分空间降序）')
  priority.slice(0, 8).forEach((c, i) => {
    console.log(`${i + 1}. ${c.subject} · ${c.chapter}（目标 ${c.targetScore} 分，提分空间 ${c.gap}）${c.weakKps.length ? ` — 薄弱考点：${c.weakKps.slice(0, 3).join('、')}` : ''}`)
  })
  console.log('')
  console.log('## 周计划（按周循环）')
  const focus = priority.slice(0, 5)
  focus.forEach((c, i) => {
    const hours = Math.round(hoursPerWeek * (c.gap / (focus.reduce((s, x) => s + Math.max(x.gap, 1), 0) || 1)) * 10) / 10
    console.log(`- 每周约 ${hours} 小时投入「${c.subject} · ${c.chapter}」：先做 study.mjs next --kp "<考点>" 刷薄弱考点，再用 exam.mjs --kp 组专项小卷`)
  })
  console.log(`- 每周 1 次限时模考（exam.mjs --paper ${paper} --random --out exam.md），周末用 study.mjs report 复盘。`)
  console.log(`- 每日用 study.mjs due 清理到期复习，study.mjs next 做新题。`)
}

function cmdReport(args) {
  const state = loadState(resolveStatePath(args))
  const bank = loadBank()
  const days = intArg(args.days, 'days', { min: 1, max: 365, fallback: 7 })
  const paper = normalizePaper(args.paper) || state.profile?.paper || null
  const since = nowTs() - days * 86400000
  const attempts = state.attempts.filter((a) => a.ts >= since && (!paper || a.paper === paper))
  const focus = state.focus.filter((f) => f.ts >= since)
  const correct = attempts.filter((a) => a.correct).length
  const accuracy = attempts.length ? correct / attempts.length : null
  const minutes = attempts.reduce((s, a) => s + (a.minutes || 0), 0)
  const focusMinutes = focus.reduce((s, f) => s + (f.minutes || 0), 0)
  const daily = new Map()
  for (const a of attempts) daily.set(a.date, (daily.get(a.date) || 0) + 1)
  if (!daily.size && !focus.length) daily.set(dateStr(), 0)
  // 连续打卡：以有作答或专注的日期为准
  const activeDates = new Set([...attempts.map((a) => a.date), ...focus.map((f) => f.date || dateStr(f.ts))])
  let streak = 0
  let offset = activeDates.has(dateStr(nowTs())) ? 0 : 1
  while (activeDates.has(dateStr(nowTs() - offset * 86400000))) {
    streak++
    offset++
  }
  const kpStat = new Map()
  for (const a of attempts) {
    const key = `${a.paper}|${a.kpId}`
    if (!kpStat.has(key)) kpStat.set(key, { paper: a.paper, kpId: a.kpId, kp: a.kp, attempts: 0, correct: 0 })
    const k = kpStat.get(key)
    k.attempts++
    if (a.correct) k.correct++
  }
  const byKp = [...kpStat.values()].map((k) => ({ ...k, accuracy: k.correct / k.attempts }))
  const weak = byKp.filter((k) => k.accuracy < 0.6).sort((a, b) => a.accuracy - b.accuracy || b.attempts - a.attempts)
  const wrong = wrongQuestions(state, paper || undefined).length
  const due = dueQuestionIds(state).filter((d) => { const q = bank.questions.find((x) => x.id === d.qid); return q && (!paper || q.paper === paper) }).length
  const report = { days, paper, attempts: attempts.length, correct, accuracy, minutes, focusMinutes, streak, wrongCount: wrong, dueCount: due, daily: [...daily.entries()].sort((a, b) => (a[0] < b[0] ? -1 : 1)), byKp, weakKps: weak.slice(0, 10) }
  if (args.json) {
    console.log(JSON.stringify(report, null, 2))
    return
  }
  const pct = accuracy === null ? '—' : `${Math.round(accuracy * 100)}%`
  console.log(`# 学习周报（近 ${days} 天${paper ? ` · ${paper}` : ''}）`)
  console.log('')
  console.log(`- 做题：${attempts.length} 题，正确 ${correct} 题，正确率 ${pct}，累计做题 ${minutes} 分钟`)
  console.log(`- 专注：${focus.length} 次，共 ${focusMinutes} 分钟`)
  console.log(`- 连续打卡：${streak} 天；错题本：${wrong} 题；今日到期复习：${due} 题`)
  console.log('')
  console.log('## 每日做题分布')
  console.log([...daily.entries()].sort((a, b) => (a[0] < b[0] ? -1 : 1)).map(([d, c]) => `${d}: ${c} 题`).join('，') || '—')
  console.log('')
  console.log('## 本周薄弱考点（正确率 < 60%）')
  if (!weak.length) console.log('暂无（样本不足或无低于 60% 的考点）。')
  else for (const w of weak.slice(0, 10)) console.log(`- ${w.paper} · ${w.kp}：${w.correct}/${w.attempts}（${Math.round(w.accuracy * 100)}%）`)
  console.log('')
  console.log('## 下周建议')
  if (weak.length) console.log(`- 优先复习：${weak.slice(0, 3).map((w) => w.kp).join('、')}，用 study.mjs next --paper ${paper || '数学二'} 自动选题。`)
  console.log(`- 每日先清 study.mjs due，再用 study.mjs next 做 8–10 题；周末用 exam.mjs 组一套限时模考。`)
}

function cmdGraph(args) {
  const state = loadState(resolveStatePath(args))
  const bank = loadBank()
  const paper = normalizePaper(args.paper) || state.profile?.paper
  if (!paper) fail('缺少 --paper（数学一 / 数学二 / 数学三）')
  const format = args.format || 'mermaid'
  const mastery = computeMastery(state, bank, paper)
  const chapters = new Map()
  for (const kp of mastery.values()) {
    const key = `${kp.subject}|${kp.chapter}`
    if (!chapters.has(key)) chapters.set(key, { subject: kp.subject, chapter: kp.chapter, kps: [] })
    chapters.get(key).kps.push(kp)
  }
  const nodes = []
  const edges = []
  for (const c of chapters.values()) {
    const chId = `ch_${nodes.length + 1}`
    nodes.push({ id: chId, type: 'chapter', label: c.chapter, subject: c.subject, kpCount: c.kps.length })
    for (const kp of c.kps.sort((a, b) => (b.questionCount || 0) - (a.questionCount || 0))) {
      const kpNodeId = `kp_${kp.kpId}`
      nodes.push({ id: kpNodeId, type: 'kp', label: kp.kp, kpId: kp.kpId, questionCount: kp.questionCount, mastery: kp.mastery, labelText: masteryLabel(kp.mastery, kp.attempts) })
      edges.push({ from: chId, to: kpNodeId, relation: '包含' })
    }
  }
  if (format === 'json') {
    console.log(JSON.stringify({ paper, nodes, edges }, null, 2))
    return
  }
  if (format === 'text') {
    for (const c of chapters.values()) {
      console.log(`\n${c.subject} · ${c.chapter}（${c.kps.length} 考点）`)
      for (const kp of c.kps.sort((a, b) => (b.questionCount || 0) - (a.questionCount || 0))) {
        console.log(`  - ${kp.kp}（${kp.questionCount} 题，${masteryLabel(kp.mastery, kp.attempts)}${kp.mastery !== null ? ' ' + Math.round(kp.mastery * 100) + '%' : ''}）`)
      }
    }
    return
  }
  const esc = (s) => String(s).replace(/"/g, "'").replace(/[()（）]/g, ' ')
  const lines = ['flowchart LR']
  let chapterIndex = 0
  for (const c of chapters.values()) {
    chapterIndex += 1
    const chId = `ch_${chapterIndex}`
    lines.push(`  subj_${esc(c.subject)}["${esc(c.subject)}"] --> ${chId}["${esc(c.chapter)}<br/>${c.kps.length} 考点"]`)
    for (const kp of c.kps.sort((a, b) => (b.questionCount || 0) - (a.questionCount || 0))) {
      const style = kp.mastery === null ? '' : kp.mastery < 0.5 ? ' class="weak"' : kp.mastery >= 0.75 ? ' class="strong"' : ''
      lines.push(`  ${chId} --> kp_${kp.kpId}["${esc(kp.kp)}（${kp.questionCount} 题）"]${style}`)
    }
  }
  // 科目节点去重：只为实际出现的科目输出节点定义
  const subjects = [...new Set([...chapters.values()].map((c) => c.subject))]
  for (const s of subjects) lines.unshift(`  subj_${esc(s)}["${esc(s)}"]`)
  lines.push('  classDef weak fill:#ffe1e1,stroke:#d33;')
  lines.push('  classDef strong fill:#e1f5e1,stroke:#2a7;')
  console.log(lines.join('\n'))
}

function cmdFocus(args) {
  const statePath = resolveStatePath(args)
  const state = loadState(statePath)
  const minutes = intArg(args.minutes, 'minutes', { min: 1, max: 180, fallback: 25 })
  const note = args.note || ''
  const entry = { ts: nowTs(), date: dateStr(), minutes, note }
  const next = { ...state, focus: [...state.focus, entry] }
  saveState(statePath, next)
  const today = next.focus.filter((f) => f.date === entry.date).reduce((s, f) => s + (f.minutes || 0), 0)
  console.log(`已记录专注 ${minutes} 分钟${note ? `（${note}）` : ''}。今日累计专注 ${today} 分钟。`)
}

/* ---------------- 入口 ---------------- */

const COMMANDS = {
  init: cmdInit,
  diagnostic: cmdDiagnostic,
  next: cmdNext,
  grade: cmdGrade,
  record: cmdRecord,
  due: cmdDue,
  mastery: cmdMastery,
  diagnose: cmdDiagnose,
  plan: cmdPlan,
  report: cmdReport,
  graph: cmdGraph,
  focus: cmdFocus,
}

function main() {
  const [cmd, ...rest] = process.argv.slice(2)
  if (!cmd || cmd === '--help' || cmd === '-h' || cmd === 'help') {
    console.log(HELP)
    return
  }
  if (!COMMANDS[cmd]) fail(`未知子命令：${cmd}。运行 node scripts/study.mjs --help 查看全部命令`)
  const args = parseArgs(rest, {
    value: ['--state', '--paper', '--target', '--exam-date', '--n', '--seed', '--kp', '--qid', '--answer', '--correct', '--mastery', '--minutes', '--mode', '--confidence', '--limit', '--days', '--hours-per-week', '--format', '--note', '--exclude-days'],
    flags: ['--json', '--record'],
  })
  if (args.help) { console.log(HELP); return }
  COMMANDS[cmd](args)
}

const isMainModule = process.argv[1] && import.meta.url === pathToFileURL(fs.realpathSync(process.argv[1])).href
if (isMainModule) main()

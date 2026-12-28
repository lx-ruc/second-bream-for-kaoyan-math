#!/usr/bin/env node
/**
 * 考研数学第二大脑 · 模考系统 CLI（智能组卷 / 打印导出 / 自动阅卷 / 错题重考）
 *
 * 用法：
 *   node scripts/exam.mjs exam --paper 数学二 [--random | --weak | --wrong | --year 2024 | --kp "考点"] [--n 22] [--seed 1] [--out exam.html] [--json]
 *   node scripts/exam.mjs grade-exam --exam <id> --answers "1:D,2:B,12:1/2" [--scores "17:8,18:10"] [--json]
 *   node scripts/exam.mjs grade-exam --manifest manifest.json --answers "..."
 */
import fs from 'node:fs'
import path from 'node:path'
import {
  loadBank, validQuestions, parseArgs, intArg, resolveStatePath, loadState, saveState, nowTs, dateStr,
  gradeObjective, withAttempt, computeMastery, wrongQuestions, seededRandom, shuffleWithRng,
  normalizePaper, fail, questionText, masteryLabel, dayDiff,
  citeQuestion, citeQuestionCompact,
} from './lib_qbank.mjs'
import { chapterWeights, defaultScore } from './study.mjs'

const HELP = `考研数学第二大脑 · 模考系统（Node 18+，零依赖）

  exam --paper 数学二 [--random|--weak|--wrong|--year 2024|--kp "考点"] [--n 22] [--seed 1]
       [--from 1987 --to 2026] [--out paper.md|paper.html] [--with-answers] [--show-source] [--json] [--no-save]
       默认组一套现行 22 题全真结构卷（选择 10×5 + 填空 6×5 + 解答 6 题 70 分 = 150 分，180 分钟）。
       --weak 按掌握度加权优先薄弱考点；--wrong 用错题本题重组；--year 取该年该卷真实整卷；--kp 只抽指定考点。
       --n 可组小题量专项卷（按题型比例分配名额）。

  grade-exam --exam <考试id> --answers "1:D,2:B,3:1/2" [--scores "17:8,18:10"] [--json] [--no-record]
       --exam 来自 exam 命令保存的记录；也支持 --manifest <file>。客观题自动判分，解答题按 --scores 给分（按步骤给分后填得分）。
       --key 只输出答案与解析（不判分）。

通用：--state <文件>（默认 ~/.kaoyan-math-study/state.json 或 $KAOYAN_STATE）`

/** 现行 2021+ 试卷结构：22 题 / 150 分 / 180 分钟。 */
export const CURRENT_STRUCTURE = [
  { type: '选择题', count: 10, score: 5 },
  { type: '填空题', count: 6, score: 5 },
  { type: '解答题', count: 6, scores: [10, 12, 12, 12, 12, 12] },
]

function examQuota(n) {
  if (n === 22) return { 选择题: 10, 填空题: 6, 解答题: 6 }
  const ratios = [['选择题', 10 / 22], ['填空题', 6 / 22], ['解答题', 6 / 22]]
  const raw = ratios.map(([type, r]) => ({ type, value: r * n, base: Math.floor(r * n), rem: r * n - Math.floor(r * n) }))
  let left = n - raw.reduce((s, x) => s + x.base, 0)
  const sorted = raw.slice().sort((a, b) => b.rem - a.rem)
  for (let i = 0; left > 0 && i < sorted.length; i++, left--) sorted[i].base += 1
  return Object.fromEntries(raw.map((x) => [x.type, x.base]))
}

function scoreForSlot(type, indexInType) {
  if (type === '选择题') return 5
  if (type === '填空题') return 5
  return indexInType === 0 ? 10 : 12
}

function typeGroup(type) {
  return type === '证明题' ? '解答题' : type
}

/**
 * 按题型名额与策略选题。
 * opts: { mode: 'random'|'weak'|'wrong', quota, pool, state, mastery, rng, excludeDays }
 */
function selectByStrategy({ mode, quota, pool, state, mastery, rng, excludeDays, wrongIds }) {
  const selected = []
  const selectedIds = new Set()
  const now = nowTs()
  const lastMap = new Map()
  for (const a of state.attempts) lastMap.set(a.qid, a)
  const isFresh = (q) => {
    const a = lastMap.get(q.id)
    return !a || dayDiff(a.ts, now) >= excludeDays
  }
  const kpWeights = new Map()
  for (const kp of mastery.values()) {
    const m = kp.mastery === null ? 0.5 : kp.mastery
    kpWeights.set(kp.kpId, Math.max(0.05, 1.05 - m))
  }
  const pickFromCandidates = (candidates, ctx) => {
    if (!candidates.length) return null
    let pool2 = candidates.filter((q) => !selectedIds.has(q.id))
    if (!pool2.length) return null
    const fresh = pool2.filter(isFresh)
    if (fresh.length) pool2 = fresh
    if (mode === 'weak') {
      // 按考点权重随机：薄弱考点权重高
      const byKp = new Map()
      for (const q of pool2) {
        if (!byKp.has(q.kpId)) byKp.set(q.kpId, [])
        byKp.get(q.kpId).push(q)
      }
      const kps = [...byKp.keys()]
      const weights = kps.map((id) => kpWeights.get(id) ?? 0.5)
      const total = weights.reduce((s, x) => s + x, 0)
      let r = rng() * total
      let chosen = kps[0]
      for (let i = 0; i < kps.length; i++) {
        r -= weights[i]
        if (r <= 0) { chosen = kps[i]; break }
      }
      const list = byKp.get(chosen)
      return list[Math.floor(rng() * list.length)]
    }
    return pool2[Math.floor(rng() * pool2.length)]
  }

  const wantCounts = [
    ['选择题', quota['选择题'] || 0],
    ['填空题', quota['填空题'] || 0],
    ['解答题', quota['解答题'] || 0],
  ]
  for (const [group, count] of wantCounts) {
    for (let i = 0; i < count; i++) {
      let candidates
      if (mode === 'wrong') {
        candidates = pool.filter((q) => typeGroup(q.type) === group && wrongIds.has(q.id))
        if (candidates.length) {
          // 错题优先选最近错的
          candidates = candidates.slice().sort((a, b) => (lastMap.get(b.id)?.ts || 0) - (lastMap.get(a.id)?.ts || 0))
          const q = candidates.find((x) => !selectedIds.has(x.id))
          if (q) { selectedIds.add(q.id); selected.push({ q, score: scoreForSlot(group, i), group }); continue }
        }
      }
      candidates = pool.filter((q) => typeGroup(q.type) === group)
      const q = pickFromCandidates(candidates, group)
      if (q) {
        selectedIds.add(q.id)
        selected.push({ q, score: scoreForSlot(group, i), group })
      }
    }
  }
  return selected
}

function buildYearExam(bank, paper, year) {
  const list = validQuestions(bank)
    .filter((q) => q.paper === paper && q.year === year)
    .sort((a, b) => a.no - b.no)
  if (!list.length) fail(`题库中没有 ${year} 年 ${paper} 的题目（可用 --from/--to 或换年份）`)
  return list.map((q) => ({
    q,
    score: Number.isFinite(q.score) && q.score > 0 ? q.score : defaultScore(q),
    group: typeGroup(q.type),
  }))
}

function formatExamMarkdown(exam, { withAnswers = false, showSource = false } = {}) {
  const lines = []
  const total = exam.items.reduce((s, x) => s + x.score, 0)
  const count = exam.items.length
  lines.push(`# ${exam.paper} 全真模拟卷（${exam.kindLabel}）`)
  lines.push('')
  lines.push(`- 考试 id：${exam.id} ｜ 题量：${count} 题 ｜ 满分：${total} 分 ｜ 建议用时：${exam.minutes} 分钟`)
  lines.push(`- 生成时间：${dateStr(exam.createdAt)} ｜ 交卷后：node scripts/exam.mjs grade-exam --exam ${exam.id} --answers "1:D,2:B,..."`)
  lines.push('')
  lines.push('> 闭卷限时作答；解答题写出必要步骤，先易后难，遇到卡壳超过 5 分钟先跳过。')
  lines.push('')
  const groups = [['选择题', '一、选择题'], ['填空题', '二、填空题'], ['解答题', '三、解答题']]
  for (const [group, title] of groups) {
    const items = exam.items.filter((x) => x.group === group)
    if (!items.length) continue
    const sum = items.reduce((s, x) => s + x.score, 0)
    const per = group === '选择题' ? `每小题 5 分` : group === '填空题' ? `每小题 5 分` : '共 70 分'
    lines.push(`## ${title}（${items.length} 小题，${per}，共 ${sum} 分）`)
    lines.push('')
    let idx = 0
    for (const item of exam.items) {
      if (item.group !== group) continue
      idx += 1
      const q = item.q
      const n = exam.items.indexOf(item) + 1
      const src = showSource ? ` 〔${citeQuestion(loadBank(), q)} · ${q.kp}〕` : ''
      lines.push(`**${n}.** ${questionText(q)}${src}`)
      lines.push('')
      if (group === '解答题') lines.push('（请写出完整解答过程）')
      lines.push('')
    }
  }
  if (withAnswers) {
    lines.push('---')
    lines.push('')
    lines.push('# 答案与解析')
    lines.push('')
    exam.items.forEach((item, i) => {
      const q = item.q
      lines.push(`**${i + 1}.** 答案：${q.answerTex || q.answer || '见解析'}（${item.score} 分）`)
      lines.push('')
      lines.push(q.solutionTex || q.solution || '（暂无解析）')
      lines.push('')
    })
  }
  return lines.join('\n')
}

function escapeHtml(s) {
  return String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
}

function formatExamHtml(exam, { withAnswers = false, showSource = false } = {}) {
  const total = exam.items.reduce((s, x) => s + x.score, 0)
  const groups = [['选择题', '一、选择题'], ['填空题', '二、填空题'], ['解答题', '三、解答题']]
  const body = []
  body.push(`<h1>${escapeHtml(exam.paper)} 全真模拟卷</h1>`)
  body.push(`<p class="meta">考试 id：${escapeHtml(exam.id)} ｜ 题量：${exam.items.length} 题 ｜ 满分：${total} 分 ｜ 建议用时：${exam.minutes} 分钟 ｜ 生成日期：${dateStr(exam.createdAt)}</p>`)
  body.push('<p class="tip">闭卷限时作答；解答题写出必要步骤，先易后难，遇到卡壳超过 5 分钟先跳过。</p>')
  let globalNo = 0
  for (const [group, title] of groups) {
    const items = exam.items.filter((x) => x.group === group)
    if (!items.length) continue
    const sum = items.reduce((s, x) => s + x.score, 0)
    body.push(`<h2>${title}（${items.length} 小题，共 ${sum} 分）</h2>`)
    for (const item of exam.items) {
      if (item.group !== group) continue
      globalNo += 1
      const q = item.q
      const src = showSource ? `<span class="src">〔${escapeHtml(citeQuestion(loadBank(), q))} · ${escapeHtml(q.kp)}〕</span>` : ''
      const stem = escapeHtml(q.stemTex || q.stem)
      body.push(`<div class="q"><div class="stem"><b>${globalNo}.</b> ${stem}${src}</div>`)
      const options = q.optionsTex && Object.keys(q.optionsTex).length ? q.optionsTex : q.options
      if (options && typeof options === 'object' && Object.keys(options).length) {
        body.push('<div class="opts">')
        for (const k of Object.keys(options).sort()) body.push(`<div class="opt">${escapeHtml(k)}. ${escapeHtml(options[k])}</div>`)
        body.push('</div>')
      }
      if (group === '解答题') body.push('<div class="space"></div>')
      body.push('</div>')
    }
  }
  if (withAnswers) {
    body.push('<h1 class="answers">答案与解析</h1>')
    exam.items.forEach((item, i) => {
      const q = item.q
      body.push(`<div class="ans"><b>${i + 1}.</b> 答案：${escapeHtml(q.answerTex || q.answer || '见解析')}（${item.score} 分）<div class="sol">${escapeHtml(q.solutionTex || q.solution || '')}</div></div>`)
    })
  }
  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(exam.paper)} 全真模拟卷</title>
<style>
  @page { size: A4; margin: 18mm 16mm; }
  body { font-family: "Songti SC", "Noto Serif SC", "SimSun", serif; color: #111; max-width: 820px; margin: 0 auto; padding: 24px 18px; line-height: 1.8; font-size: 15px; }
  h1 { font-size: 22px; text-align: center; margin: 8px 0 6px; }
  h2 { font-size: 17px; margin: 22px 0 8px; }
  .meta, .tip { font-size: 13px; color: #444; text-align: center; margin: 4px 0; }
  .tip { text-align: left; }
  .q { margin: 14px 0 18px; break-inside: avoid; }
  .stem { margin-bottom: 6px; }
  .opts { display: grid; grid-template-columns: 1fr 1fr; gap: 4px 18px; margin: 4px 0 0 20px; }
  .opt { text-indent: 0; }
  .space { height: 160px; border-bottom: 1px dashed #bbb; margin-top: 8px; }
  .src { color: #777; font-size: 12px; margin-left: 4px; }
  .answers { page-break-before: always; }
  .ans { margin: 12px 0; break-inside: avoid; }
  .sol { margin-left: 16px; color: #222; }
  @media print { body { padding: 0; max-width: none; } .q { break-inside: avoid; } }
</style>
<script>
  window.MathJax = {
    tex: { inlineMath: [['$', '$']], displayMath: [['$$', '$$']] },
    options: { skipHtmlTags: ['script', 'noscript', 'style', 'textarea', 'pre', 'code'] }
  };
</script>
<script async src="https://cdn.jsdelivr.net/npm/mathjax@3.2.2/es5/tex-mml-chtml.js" integrity="sha384-Wuix6BuhrWbjDBs24bXrjf4ZQ5aFeFWBuKkFekO2t8xFU0iNaLQfp2K6/1Nxveei" crossorigin="anonymous"></script>
</head>
<body>
${body.join('\n')}
</body>
</html>
`
}

function cmdExam(args) {
  const statePath = resolveStatePath(args)
  const state = loadState(statePath)
  const bank = loadBank()
  const paper = normalizePaper(args.paper) || state.profile?.paper
  if (!paper) fail('缺少 --paper（数学一 / 数学二 / 数学三）')
  const stateForRun = state
  const rng = seededRandom(intArg(args.seed, 'seed', { min: 1, max: 999999, fallback: nowTs() % 100000 + 1 }))
  const excludeDays = intArg(args.excludeDays, 'exclude-days', { min: 0, max: 365, fallback: 14 })
  const from = intArg(args.from, 'from', { min: 1987, max: 2026, fallback: 1987 })
  const to = intArg(args.to, 'to', { min: 1987, max: 2026, fallback: 2026 })
  const kind = args.year ? 'year' : args.wrong ? 'wrong' : args.weak ? 'weak' : 'random'
  if ([args.year, args.wrong, args.weak].filter(Boolean).length > 1) fail('--year / --wrong / --weak 只能选一个')
  const nArg = intArg(args.n, 'n', { min: 4, max: 30, fallback: null })

  let items
  let minutes = 180
  let kindLabel
  if (kind === 'year') {
    const year = intArg(args.year, 'year', { min: 1987, max: 2026 })
    items = buildYearExam(bank, paper, year)
    minutes = items.length >= 20 ? 180 : Math.max(60, Math.round(items.reduce((s, x) => s + x.score, 0) * 1.2))
    kindLabel = `${year} 年真题整卷`
  } else {
    const n = nArg || 22
    if (n !== 22 && n < 4) fail('--n 需为 4–30 的整数（不传则组 22 题全真卷）')
    const quota = examQuota(n)
    let pool = validQuestions(bank).filter((q) => q.paper === paper && q.year >= from && q.year <= to)
    if (args.kp) {
      const kw = String(args.kp).trim()
      pool = pool.filter((q) => q.kp.includes(kw) || q.kpId === kw)
      if (!pool.length) fail(`没有匹配考点「${kw}」的题目`)
    }
    const wrongList = wrongQuestions(state, paper)
    const wrongIds = new Set(wrongList.map((w) => w.qid))
    const mastery = computeMastery(state, bank, paper)
    items = selectByStrategy({ mode: kind, quota, pool, state: stateForRun, mastery, rng, excludeDays, wrongIds })
    // 若某题型名额不足（例如 --wrong 错题太少），用同题型随机补满
    for (const [group, count] of [['选择题', quota['选择题']], ['填空题', quota['填空题']], ['解答题', quota['解答题']]]) {
      const have = items.filter((x) => x.group === group).length
      if (have >= count) continue
      const used = new Set(items.map((x) => x.q.id))
      const candidates = shuffleWithRng(pool.filter((q) => typeGroup(q.type) === group && !used.has(q.id)), rng)
      for (let i = 0; i < count - have && i < candidates.length; i++) {
        items.push({ q: candidates[i], score: scoreForSlot(group, have + i), group })
      }
    }
    // 按 选择→填空→解答 排列
    const orderGroup = { 选择题: 1, 填空题: 2, 解答题: 3 }
    items.sort((a, b) => orderGroup[a.group] - orderGroup[b.group])
    minutes = n === 22 ? 180 : Math.max(30, Math.round(n * 8))
    kindLabel = kind === 'wrong' ? '错题重考卷' : kind === 'weak' ? '薄弱考点强化卷' : args.kp ? `考点专项卷（${args.kp}）` : '随机组卷'
  }

  const examId = `exam-${nowTs().toString(36)}-${Math.floor(rng() * 1e4)}`
  const exam = {
    id: examId,
    createdAt: nowTs(),
    paper,
    kind,
    kindLabel,
    minutes,
    items: items.map((x) => ({ q: x.q, score: x.score, group: x.group })),
  }
  const qids = exam.items.map((x) => x.q.id)
  const scores = exam.items.map((x) => x.score)

  if (!args.noSave) {
    const record = { id: examId, createdAt: exam.createdAt, paper, kind, kindLabel, qids, scores, minutes, answers: null, totalScore: null }
    saveState(statePath, { ...state, exams: [...state.exams, record] })
  }

  const output = { id: examId, paper, kind, kindLabel, minutes, count: exam.items.length, totalScore: exam.items.reduce((s, x) => s + x.score, 0), questions: exam.items.map((x, i) => ({ index: i + 1, id: x.q.id, year: x.q.year, paper: x.q.paper, no: x.q.no, type: x.q.type, score: x.score, kp: x.q.kp })) }
  if (args.out) {
    const outPath = path.resolve(args.out)
    const html = outPath.toLowerCase().endsWith('.html') || outPath.toLowerCase().endsWith('.htm')
    const content = html ? formatExamHtml(exam, { withAnswers: !!args.withAnswers, showSource: !!args.showSource }) : formatExamMarkdown(exam, { withAnswers: !!args.withAnswers, showSource: !!args.showSource })
    fs.mkdirSync(path.dirname(outPath), { recursive: true })
    fs.writeFileSync(outPath, content, 'utf8')
    output.out = outPath
  }
  if (args.json) {
    console.log(JSON.stringify(output, null, 2))
    return
  }
  if (!args.out) {
    console.log(formatExamMarkdown(exam, { withAnswers: !!args.withAnswers, showSource: !!args.showSource }))
    console.log('')
    console.log(`> 考试 id：${examId}（已保存到状态，可用 node scripts/exam.mjs grade-exam --exam ${examId} --answers "1:D,2:B,..." 判分）`)
  } else {
    console.log(`已生成${exam.kindLabel}：${output.out}（${output.count} 题，满分 ${output.totalScore}，考试 id：${examId}）。`)
    console.log(`判分：node scripts/exam.mjs grade-exam --exam ${examId} --answers "1:D,2:B,..."`)
  }
}

function parsePairs(text, name) {
  const map = new Map()
  if (!text) return map
  for (const part of String(text).split(',')) {
    const p = part.trim()
    if (!p) continue
    const idx = p.indexOf(':')
    if (idx === -1) fail(`${name} 格式应为 "序号:值,序号:值"，出错项：${p}`)
    const k = Number(p.slice(0, idx).trim())
    if (!Number.isInteger(k) || k < 1) fail(`${name} 序号不合法：${p}`)
    map.set(k, p.slice(idx + 1).trim())
  }
  return map
}

function cmdGradeExam(args) {
  const statePath = resolveStatePath(args)
  const state = loadState(statePath)
  const bank = loadBank()
  let manifest
  if (args.exam) {
    manifest = state.exams.find((e) => e.id === args.exam)
    if (!manifest) fail(`状态文件中找不到考试 id：${args.exam}`)
  } else if (args.manifest) {
    try {
      manifest = JSON.parse(fs.readFileSync(path.resolve(args.manifest), 'utf8'))
    } catch (error) {
      fail(`manifest 读取失败：${error.message}`)
    }
  } else {
    fail('需要 --exam <考试id> 或 --manifest <file>')
  }
  if (!Array.isArray(manifest.qids)) fail('考试 manifest 缺少 qids')
  const questions = manifest.qids.map((id) => {
    const q = bank.questions.find((x) => x.id === id)
    if (!q) fail(`manifest 中题目 id=${id} 不在题库`)
    return q
  })
  if (args.key) {
    questions.forEach((q, i) => {
      console.log(`**${i + 1}.** 答案：${q.answerTex || q.answer || '见解析'}`)
      console.log('')
      console.log(q.solutionTex || q.solution || '（暂无解析）')
      console.log('')
    })
    return
  }
  const answers = parsePairs(args.answers, '--answers')
  const scores = parsePairs(args.scores, '--scores')
  if (!answers.size && !scores.size) fail('需要 --answers "序号:答案,..."（解答题可另外用 --scores "序号:得分,..."）；只看答案用 --key')

  const results = []
  let totalEarned = 0
  let totalMax = 0
  let objectiveCount = 0
  let objectiveCorrect = 0
  let stateNext = state
  const now = nowTs()
  questions.forEach((q, i) => {
    const index = i + 1
    const maxScore = Number(manifest.scores?.[i]) || defaultScore(q)
    const ans = answers.get(index)
    const givenScore = scores.get(index)
    const obj = gradeObjective(q, ans)
    let status = 'ungraded'
    let earned = null
    let correct = null
    if (obj.objective && ans !== undefined) {
      const auto = obj.correct
      if (givenScore !== undefined) {
        earned = Math.max(0, Math.min(maxScore, Number(givenScore) || 0))
        correct = earned >= 0.6 * maxScore
        status = 'graded'
      } else if (auto !== null) {
        earned = auto ? maxScore : 0
        correct = auto
        status = 'graded'
        objectiveCount += 1
        if (auto) objectiveCorrect += 1
      } else {
        status = 'needs_review'
      }
    } else if (!obj.objective && givenScore !== undefined) {
      earned = Math.max(0, Math.min(maxScore, Number(givenScore) || 0))
      correct = earned >= 0.6 * maxScore
      status = 'graded'
    } else if (!obj.objective && ans !== undefined) {
      // 解答题只给了答案文本，未给分数：暂记未判
      status = 'needs_review'
    }
    if (earned !== null) totalEarned += earned
    totalMax += maxScore
    if (status === 'graded' && correct !== null && !args.noRecord) {
      stateNext = withAttempt(stateNext, {
        q, correct, minutes: null, mode: 'exam',
        answer: ans ?? null, ts: now,
      })
    }
    results.push({ index, qid: q.id, year: q.year, paper: q.paper, no: q.no, type: q.type, kp: q.kp, maxScore, answer: ans ?? null, expected: q.answer, expectedTex: q.answerTex, status, correct, earned })
  })
  if (!args.noRecord) {
    const updatedExams = stateNext.exams.map((e) => (e.id === manifest.id ? { ...e, answers: Object.fromEntries(answers), scores: Object.fromEntries(scores), totalScore: totalEarned, gradedAt: now } : e))
    stateNext = { ...stateNext, exams: updatedExams }
    saveState(statePath, stateNext)
  }
  const summary = {
    examId: manifest.id || null, paper: manifest.paper || null, totalEarned, totalMax,
    gradedCount: results.filter((r) => r.status === 'graded').length,
    needsReview: results.filter((r) => r.status === 'needs_review' || r.status === 'ungraded').length,
    objectiveAccuracy: objectiveCount ? objectiveCorrect / objectiveCount : null,
    wrong: results.filter((r) => r.status === 'graded' && r.correct === false).map((r) => ({ index: r.index, qid: r.qid, kp: r.kp, year: r.year, paper: r.paper, no: r.no })),
    results,
  }
  if (args.json) {
    console.log(JSON.stringify(summary, null, 2))
    return
  }
  console.log(`# 模考判分结果（${manifest.kindLabel || manifest.kind || '模考'}${manifest.paper ? ' · ' + manifest.paper : ''}）`)
  console.log('')
  console.log(`- 得分：${totalEarned} / ${totalMax}`)
  if (objectiveCount) console.log(`- 客观题：${objectiveCorrect}/${objectiveCount}（${Math.round((objectiveCorrect / objectiveCount) * 100)}%）`)
  if (summary.needsReview) console.log(`- 待人工/模型判分：${summary.needsReview} 题（解答题用 --scores "序号:得分" 补分）`)
  console.log('')
  console.log('| 题号 | 题目 | 题型 | 考点 | 你的答案 | 正误 | 得分 |')
  console.log('|---|---|---|---|---|---|---|')
  for (const r of results) {
    const mark = r.status === 'graded' ? (r.correct ? '✅' : '❌') : (r.status === 'needs_review' ? '待判' : '未答')
    console.log(`| ${r.index} | ${citeQuestionCompact(loadBank(), questions[r.index - 1])} | ${r.type} | ${r.kp} | ${r.answer ?? '—'} | ${mark} | ${r.earned ?? '—'}/${r.maxScore} |`)
  }
  if (summary.wrong.length) {
    console.log('')
    console.log(`## 待订正（${summary.wrong.length} 题）`)
    for (const w of summary.wrong) {
      const q = questions[w.index - 1]
      console.log(`- 第 ${w.index} 题（${citeQuestion(loadBank(), q)} · ${w.kp}）：正确答案 ${q.answerTex || q.answer}`)
    }
  }
  console.log('')
  console.log('错题已写入状态，可用 `node scripts/exam.mjs exam --paper ' + (manifest.paper || '数学二') + ' --wrong` 组错题重考卷；用 study.mjs report 查看周报。')
}

const COMMANDS = { exam: cmdExam, 'grade-exam': cmdGradeExam }

function main() {
  const [cmd, ...rest] = process.argv.slice(2)
  if (!cmd || cmd === '--help' || cmd === '-h' || cmd === 'help') {
    console.log(HELP)
    return
  }
  if (!COMMANDS[cmd]) fail(`未知子命令：${cmd}。运行 node scripts/exam.mjs --help`)
  const args = parseArgs(rest, {
    value: ['--state', '--paper', '--year', '--from', '--to', '--n', '--seed', '--kp', '--out', '--exam', '--manifest', '--answers', '--scores', '--exclude-days'],
    flags: ['--random', '--weak', '--wrong', '--with-answers', '--show-source', '--json', '--no-save', '--no-record', '--key'],
  })
  if (args.help) { console.log(HELP); return }
  COMMANDS[cmd](args)
}

main()

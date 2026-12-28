#!/usr/bin/env node
/**
 * 考研数学第二大脑 · 真题档案室 CLI（迁移自小程序 packageBank 浏览/搜题 + engine 匹配/判定）
 *
 * 能力：
 *   browse   按年份 / 章节 / 考点 / 题型浏览真题
 *   show     题目详情（LaTeX 题干、选项、答案、解析、考点热度、标准思路）
 *   match    题干 2-gram 匹配 → 最可能的考点 top3（带置信度，需用户确认）
 *   original 原题判定 + 刷题价值分带（真题级 0.55 / 同考法 0.34 / 考法存疑 0.23）
 *   judge    纠偏判定：卷种超纲 / 偏离标准思路 / 贴合高频/低频/近六年未考
 *   intake   记一道题：考点候选 + 刷题价值 + 是否原题 + 四档掌握度选项（一次输出）
 *   assess   值不值得刷（rubric 五维评分：收益 R、性价比 R/C、每 10 分钟收益、结论）
 *   fav / wrong / favs / wrongs  收藏与错题本（按卷）
 *
 * 用法：node scripts/qbank.mjs <command> [options]
 */
import fs from 'node:fs'
import {
  loadBank, validQuestions, findQuestion, parseArgs, resolveStatePath, loadState, saveState,
  normalizePaper, gradeObjective, fail, normalizeAnswer,
  occurrencesOf, citeQuestion, dedupeById,
} from './lib_qbank.mjs'
import { loadData, kpById, heatOf, fullHeatOf, findKpNodes, VOL_NAME } from './lib_extra.mjs'

const HELP = `考研数学第二大脑 · 真题档案室 / 搜题 / 判定（Node 18+，零依赖）

  stats    [--paper 数学二] [--json]                         题库统计（年份 / 章节 / 考点 / 题型）
  browse   [--paper 数学二] [--year 2024] [--chapter 关键字] [--kp 关键字] [--type 选择题] [--limit 30] [--json]
  show     --id 2032 [--json]                                题目详情 + 考点热度 + 标准思路
  match    (--text "题干" | --query-file 文件) [--paper 数学二] [--top 3] [--json]
  original (--text "题干" | --query-file 文件) [--paper 数学二] [--json]
                                                          原题判定（相似度 ≥ 0.55 命中）+ 刷题价值分带
  judge    --kp <kpId或考点名> [--fam 1|0] [--paper 数学二] [--json]
                                                          纠偏判定：超纲 / 族外解法 / 贴合高频·低频·未考；--fam 0 表示族外解法
  intake   (--text "题干" | --query-file 文件) [--paper 数学二] [--json]
                                                          记一道题：考点候选 + 原题/刷题价值 + 建议掌握度档位
  assess   --paper 数学二 --tags H2.3,H3.2 --fidelity 1,1,1,1,1,1 [--transfer high] [--level 掌握]
           [--format 解答] [--minutes 15] [--veto 超纲] [--personal 0.5] [--band worth] [--json]
                                                          值不值得刷（rubric 五维评分）
  fav      --id 2032 [--remove]                              收藏 / 取消收藏
  wrong    --id 2032 [--remove]                              错题本 / 移出
  favs     [--paper 数学二] [--json]                         收藏列表
  wrongs   [--paper 数学二] [--json]                         错题本列表

通用：--state <文件>（默认 ~/.kaoyan-math-study/state.json 或 $KAOYAN_STATE）`

/* ---------------- 文本归一与 2-gram 匹配（与小程序 engine.js 同口径） ---------------- */

const SCRIPT_RE = /[⁰¹²³⁴⁵⁶⁷⁸⁹⁺⁻⁼⁽⁾ⁿⁱ₀₁₂₃₄₅₆₇₈₉ₙᵢⱼₖ]/g
const SCRIPT_MAP = (() => {
  const m = {}
  const sup = '⁰¹²³⁴⁵⁶⁷⁸⁹⁺⁻⁼⁽⁾ⁿⁱ'
  const supV = '0123456789+-=()ni'
  const sub = '₀₁₂₃₄₅₆₇₈₉ₙᵢⱼₖ'
  const subV = '0123456789nijk'
  for (let i = 0; i < sup.length; i++) m[sup[i]] = supV[i]
  for (let i = 0; i < sub.length; i++) m[sub[i]] = subV[i]
  return m
})()

function normText(s) {
  return String(s || '')
    .replace(SCRIPT_RE, (c) => SCRIPT_MAP[c] || c)
    .replace(/[\^_]/g, '')
    .replace(/[\s　]/g, '')
    .replace(/[，。、；：？！“”‘’（）【】《》「」(),.;:?!"'`]/g, '')
    .toLowerCase()
}

function grams(s, n = 2) {
  const t = normText(s)
  const set = new Map()
  for (let i = 0; i + n <= t.length; i++) set.set(t.substr(i, n), 1)
  return set
}

let stemIndexCache = null
function stemIndex() {
  if (stemIndexCache) return stemIndexCache
  const bank = loadBank()
  const list = []
  for (const q of validQuestions(bank)) {
    const g = grams(q.stem)
    if (g.size < 8) continue
    list.push({ q, keys: [...g.keys()], set: g })
  }
  stemIndexCache = list
  return list
}

function jaccard(probe, item) {
  const small = probe.keys.length < item.keys.length ? probe : item
  const big = small === probe ? item : probe
  let inter = 0
  for (const k of small.keys) if (big.set.has(k)) inter++
  return inter / (small.keys.length + item.keys.length - inter)
}

function readQueryText(args) {
  if (args.text !== undefined) return String(args.text)
  if (args.queryFile) {
    try {
      return fs.readFileSync(args.queryFile, 'utf8')
    } catch (error) {
      fail(`读取 --query-file 失败：${error.message}`)
    }
  }
  if (args._[0]) return args._[0]
  fail('缺少题干：用 --text "题干" 或 --query-file 文件')
}

function readPaper(args, state) {
  return normalizePaper(args.paper) || state?.profile?.paper || null
}

function paperVol(paper) {
  return paper === '数学一' ? '1' : paper === '数学二' ? '2' : paper === '数学三' ? '3' : null
}

/* ---------------- 匹配 / 原题 / 刷题价值 ---------------- */

const PRACTICE_EXAM = 0.55
const PRACTICE_WORTH = 0.34
const PRACTICE_EDGE = 0.23

function closestInBank(text, paper) {
  const g = grams(text)
  if (g.size < 6) return null
  const probe = { keys: [...g.keys()], set: g }
  let best = null
  for (const it of stemIndex()) {
    if (paper && it.q.paper !== paper) continue
    const s = jaccard(probe, it)
    if (!best || s > best.sim) best = { it, sim: s }
  }
  if (!best) return null
  const q = best.it.q
  return { q, sim: best.sim }
}

function practiceValueOf(text, paper) {
  const best = closestInBank(text, paper)
  if (!best) return null
  const q = best.q
  const sim = Math.round(best.sim * 100)
  const kpNode = kpById().get(q.kpId)
  const h = kpNode && paper ? heatOf(kpNode, paperVol(paper)) : { n6: 0, total: 0 }
  let band
  let title
  let desc
  const label = citeQuestion(loadBank(), q)
  if (best.sim >= PRACTICE_EXAM) {
    band = 'exam'; title = '真题级 · 值得精刷'
    desc = `与 ${label} 相似度 ${sim}%，就是这道真题（或其轻微变式）。`
  } else if (best.sim >= PRACTICE_WORTH) {
    band = 'worth'; title = '同考法 · 值得刷'
    desc = `最接近 ${label}（${sim}%）。这个接近程度超过 95% 的同考点真题对，考法在真题射程内。`
  } else if (best.sim >= PRACTICE_EDGE) {
    band = 'edge'; title = '考法存疑 · 挑着做'
    desc = `最接近 ${label}（${sim}%）。考点沾边，但考法与真题有距离，做过对答案即可，别深究。`
  } else {
    band = 'skip'; title = '真题不考 · 建议跳过'
    desc = `与全部真题最接近也只有 ${sim}%（低于跨考点噪声线）。近 18 年没这么考过，做它是在花时间。`
  }
  return {
    band, title, desc, sim,
    kp: q.kpId, kpName: q.kp, paper: q.paper, year: q.year, no: q.no, qid: q.id,
    occurrences: occurrencesOf(loadBank(), q),
    label, n6: h.n6, total: h.total, likelyOriginal: best.sim >= PRACTICE_EXAM,
  }
}

function matchStem(text, paper) {
  const g = grams(text)
  if (g.size < 6) return []
  const probe = { keys: [...g.keys()], set: g }
  const best = new Map()
  for (const it of stemIndex()) {
    if (paper && it.q.paper !== paper) continue
    const s = jaccard(probe, it)
    const kp = it.q.kpId
    if (!best.has(kp) || s > best.get(kp).sim) best.set(kp, { kp, sim: s, q: it.q })
  }
  const list = [...best.values()].filter((x) => x.sim > 0.08).sort((a, b) => b.sim - a.sim).slice(0, 3)
  const top = list[0] ? list[0].sim : 0
  const second = list[1] ? list[1].sim : 0
  const conf = Math.min(1, top * 1.6 + (top - second) * 1.2)
  return list.map((x, i) => ({
    kp: x.kp, name: x.q.kp, sim: Math.round(x.sim * 100), conf: i === 0 ? Math.round(conf * 100) : 0,
    sample: citeQuestion(loadBank(), x.q),
  }))
}

/* ---------------- 纠偏判定 ---------------- */

function judgeKp(kpId, paper, famN) {
  const node = kpById().get(kpId) || findKpNodes(kpId)[0]
  if (!node) return { kind: 'error', title: '考点不存在', desc: '' }
  const vol = paperVol(paper)
  if (vol && String(node.scope || '').indexOf(vol) < 0) {
    return { kind: 'off', title: '超纲 · 直接跳过', desc: `这个考点不在${paper}的考试范围内，做它是在花时间。`, heat: heatOf(node, vol) }
  }
  const h = vol ? heatOf(node, vol) : heatOf(node, null)
  const fams = (node.fam || {})[vol] || []
  if (!fams.length) return { kind: 'nodata', title: '只记掌握度 · 不出纠偏', desc: '这个考点还没有逐题精讲，没有标准思路族可比对。先把它记进题库，等语料补上再判定。', heat: h }
  if (famN === null || famN === undefined) return { kind: 'pending', title: '等你选完思路', desc: '', heat: h, fams }
  if (famN === 0) return { kind: 'off-method', title: '偏离 · 族外解法', desc: `你用的解法不落在这个考点的 ${fams.length} 条标准思路里。考研极少奖励偏门技巧，先回到标准解法，别在这条路上加练。`, heat: h, fams }
  const fam = fams.find((f) => f.n === famN)
  if (!fam) return { kind: 'error', title: `思路编号 ${famN} 不存在`, desc: '', heat: h, fams }
  if (h.n6 >= 3) return { kind: 'ok-hot', title: '贴合 · 高频考点', desc: `思路「${fam.t}」在射程内，这个考点近六年考了 ${h.n6} 次。这类题值得反复练到不用想。`, heat: h, fams, fam }
  if (h.n6 >= 1) return { kind: 'ok-cold', title: '贴合 · 低频考点', desc: `思路对，但这个考点近六年只考了 ${h.n6} 次。掌握思路即可，不必刷同类题。`, heat: h, fams, fam }
  return { kind: 'ok-gone', title: '贴合 · 近六年未考', desc: '思路是对的，但这个考点 2021 年以来没再出现。有余力再做，优先级排在后面。', heat: h, fams, fam }
}

/* ---------------- assess（值不值得刷，rubric 五维评分） ---------------- */

function assessValue(opts) {
  const rubric = loadData('rubric.json')
  const exam = opts.paper
  const tags = opts.tags || []
  const mainCode = (tags[0] || '').split('.')[0].toUpperCase()
  const notes = []
  const veto = []
  for (const c of opts.veto || []) {
    if ((rubric.veto || []).some((v) => v.code === c) && !veto.includes(c)) veto.push(c)
  }
  const syl = loadData('syllabus.json')
  const examShort = exam === '数学一' ? '数一' : exam === '数学二' ? '数二' : exam === '数学三' ? '数三' : exam
  if (mainCode) {
    const ch = (syl.chapters || []).find((c) => c.code === mainCode)
    if (!ch) { veto.push('卷种错配'); notes.push(`${tags[0]} 的编码 ${mainCode} 不在大纲编码表内`) }
    else if (!(ch.exams || []).includes(examShort)) {
      veto.push('卷种错配')
      notes.push(`${tags[0]}（${ch.code}）不属于${exam}（该章适用：${(ch.exams || []).join('、')}）`)
    }
  } else {
    notes.push('未给主考点大纲编码，不做卷种校验')
  }
  const flags = opts.fidelity || []
  const fidelity = flags.length === 6 ? flags.filter((x) => Number(x) === 1).length / 6 : 0
  let mastery = 0.6
  if (opts.level && rubric.levels && rubric.levels[opts.level] !== undefined) mastery = rubric.levels[opts.level]
  else notes.push('层级未逐条标注，取中性值 0.6')
  const ratios = (rubric.subject_ratio || {})[examShort] || {}
  const maxRatio = Math.max(0, ...Object.values(ratios))
  const coefMatch = String(rubric.coverage_formula || '').match(/\d+(?:\.\d+)?/g) || []
  const base = Number(coefMatch[0])
  const factor = Number(coefMatch[1])
  const rSubj = mainCode ? (ratios[mainCode[0]] || 0) : 0
  const coverage = Number.isFinite(base) ? base + factor * (maxRatio ? rSubj / maxRatio : 0) : 0.6
  let transfer
  if (typeof opts.transfer === 'number') transfer = Math.min(1, Math.max(0, opts.transfer))
  else if (opts.transfer && rubric.transfer && rubric.transfer[opts.transfer] !== undefined) transfer = rubric.transfer[opts.transfer]
  else { transfer = rubric.transfer.mid; notes.push('迁移价值未指定，按默认 mid') }
  let personal = rubric.personal.neutral
  if (opts.personal !== undefined) {
    const p = Number(opts.personal)
    if (Number.isFinite(p)) personal = Math.min(1, Math.max(0, p))
  }
  const raw = { mastery, coverage, fidelity, transfer, personal }
  let R = 0
  for (const d of rubric.dimensions || []) R += (raw[d.key] || 0) * d.weight * 100
  R = Math.round(R * 10) / 10
  const defs = rubric.default_minutes || {}
  let C = Number(opts.minutes) > 0 && Number.isFinite(Number(opts.minutes)) ? Number(opts.minutes) : (defs[opts.format] || defs['解答'] || 15)
  if (!Number.isFinite(C) || C <= 0) C = 15
  const th = rubric.thresholds || {}
  let verdict
  let reason
  if (veto.length) { verdict = 'skip'; reason = `启发式：命中硬否决 ${veto.join('、')}` }
  else if (fidelity <= th.hard_fidelity) { verdict = 'skip'; reason = `启发式：贴近度 ${Math.round(fidelity * 6)}/6 ≤ ${th.hard_fidelity}，偏离真题命题特征` }
  else if (R < th.optional_score) { verdict = 'skip'; reason = `启发式：收益 ${R} < ${th.optional_score}，投入产出不划算` }
  else if (R >= th.worth_score && fidelity >= th.worth_fidelity) { verdict = 'worth'; reason = `启发式：值得做（收益 ${R} ≥ ${th.worth_score} 且贴近度 ${Math.round(fidelity * 6)}/6 ≥ ${th.worth_fidelity}）` }
  else { verdict = 'optional'; reason = '启发式：可选（收益或贴近度未同时达到「值得做」门槛，建议限时做或只做通法部分）' }
  if (notes.length) reason += '；' + notes.join('；')
  const band = opts.band || ''
  const conflictWithFact = (verdict === 'worth' && (band === 'edge' || band === 'skip')) || (verdict === 'skip' && (band === 'exam' || band === 'worth'))
  return {
    fidelity: Math.round(fidelity * 1000) / 1000, R, C,
    value: Math.round((R / C) * 100) / 100,
    per10: Math.round((R / C) * 10 * 10) / 10,
    verdict, reason,
    scores: { ...raw, weights: Object.fromEntries((rubric.dimensions || []).map((d) => [d.key, d.weight])) },
    veto, conflictWithFact, disclaimer: rubric.disclaimer || '',
  }
}

/* ---------------- 子命令 ---------------- */

function fmtQuestion(q, { full = false, bank = null } = {}) {
  const lines = []
  lines.push(`**id:${q.id} · ${citeQuestion(bank || loadBank(), q)} · ${q.type}${q.score ? ' · ' + q.score + ' 分' : ''} · 考点：${q.kp}**`)
  lines.push('')
  lines.push(q.stemTex || q.stem || '')
  if (q.options && Object.keys(q.options).length) {
    const opts = q.optionsTex && Object.keys(q.optionsTex).length ? q.optionsTex : q.options
    for (const k of Object.keys(opts).sort()) lines.push(`${k}. ${opts[k]}`)
  }
  if (full) {
    lines.push('')
    lines.push(`**答案：** ${q.answerTex || q.answer || '见解析'}`)
    lines.push('')
    lines.push(q.solutionTex || q.solution || '（暂无解析）')
  }
  return lines.join('\n')
}

function cmdStats(args) {
  const bank = loadBank()
  const paper = normalizePaper(args.paper)
  const list = validQuestions(bank).filter((q) => !paper || q.paper === paper)
  const byYear = {}
  const byChapter = {}
  const byType = {}
  for (const q of list) {
    byYear[q.year] = (byYear[q.year] || 0) + 1
    const chKey = `${q.subject}·${q.chapter}`
    byChapter[chKey] = (byChapter[chKey] || 0) + 1
    byType[q.type] = (byType[q.type] || 0) + 1
  }
  if (args.json) {
    console.log(JSON.stringify({ paper: paper || '全卷', total: list.length, byYear, byChapter, byType, meta: bank.meta }, null, 2))
    return
  }
  console.log(`# 真题档案室统计（${paper || '全卷'} · ${list.length} 题）`)
  console.log('')
  console.log(`- 题型：${Object.entries(byType).map(([k, v]) => `${k} ${v}`).join('，')}`)
  console.log(`- 年份：${Math.min(...Object.keys(byYear).map(Number))}–${Math.max(...Object.keys(byYear).map(Number))}（共 ${Object.keys(byYear).length} 年；各年题量 ${Object.entries(byYear).map(([y, n]) => `${y}:${n}`).join(' ')}）`)
  console.log('')
  console.log('## 章节题量')
  for (const [k, v] of Object.entries(byChapter).sort((a, b) => b[1] - a[1])) console.log(`- ${k}：${v}`)
}

function cmdBrowse(args) {
  const bank = loadBank()
  const limit = args.limit === undefined ? 30 : Number(args.limit)
  if (!Number.isInteger(limit) || limit < 1 || limit > 500) fail('--limit 需为 1–500 的整数')
  const paper = normalizePaper(args.paper)
  let list = validQuestions(bank).filter((q) => !paper || q.paper === paper)
  if (args.year) list = list.filter((q) => q.year === Number(args.year))
  if (args.chapter) list = list.filter((q) => q.chapter.includes(args.chapter) || q.subject.includes(args.chapter))
  if (args.kp) list = list.filter((q) => q.kp.includes(args.kp) || q.kpId === args.kp)
  if (args.type) list = list.filter((q) => q.type === args.type || q.type.includes(args.type))
  list = list.slice().sort((a, b) => b.year - a.year || a.no - b.no || a.paper.localeCompare(b.paper))
  const shown = list.slice(0, limit)
  if (args.json) {
    console.log(JSON.stringify({ total: list.length, count: shown.length, questions: shown.map((q) => ({ id: q.id, year: q.year, paper: q.paper, no: q.no, type: q.type, score: q.score, chapter: q.chapter, kp: q.kp, stem: q.stem })) }, null, 2))
    return
  }
  console.log(`# 真题档案室（${shown.length}/${list.length} 题）`)
  console.log('')
  console.log('| id | 年份 | 卷别 | 题号 | 题型 | 分值 | 考点 | 题干摘要 |')
  console.log('|---|---|---|---|---|---|---|---|')
  for (const q of shown) {
    const summary = String(q.stem || '').replace(/\s+/g, ' ').slice(0, 42)
    console.log(`| ${q.id} | ${q.year} | ${q.paper} | ${q.no} | ${q.type} | ${q.score ?? '—'} | ${q.kp} | ${summary} |`)
  }
  if (list.length > shown.length) console.log(`\n还有 ${list.length - shown.length} 题未显示；用 --limit 调整或加筛选条件。`)
}

function cmdShow(args) {
  const bank = loadBank()
  if (!args.id) fail('缺少 --id')
  const q = findQuestion(bank, args.id)
  const node = kpById().get(q.kpId)
  const vol = paperVol(q.paper)
  const heat = node && vol ? fullHeatOf(node, vol) : null
  const fams = node ? ((node.fam || {})[vol] || []) : []
  if (args.json) {
    console.log(JSON.stringify({ ...q, heat, fams, topicHeat: node ? fullHeatOf(node, null) : null }, null, 2))
    return
  }
  console.log(fmtQuestion(q, { full: true, bank }))
  console.log('')
  console.log(`## 考点热度（${q.paper} · ${q.kp} · kpId:${q.kpId}）`)
  if (heat) console.log(`- 近六年 2021–2026：${heat.n6} 次 ｜ 2009–2020：${heat.old} 次 ｜ 1987–2008（题面判定）：${heat.arc} 次 ｜ 40 年合计：${heat.all} 次`)
  if (fams.length) {
    console.log('')
    console.log(`## 标准思路族（${q.paper}）`)
    for (const f of fams) console.log(`${f.n}. ${f.t}`)
  }
}

function cmdMatch(args) {
  const state = loadState(resolveStatePath(args))
  const paper = readPaper(args, state)
  const text = readQueryText(args)
  const top = args.top === undefined ? 3 : Number(args.top)
  const list = matchStem(text, paper).slice(0, top)
  if (args.json) { console.log(JSON.stringify({ paper: paper || null, candidates: list }, null, 2)); return }
  if (!list.length) { console.log('题干太短或匹配不到考点。确认题干文本完整后重试（或去掉 --paper 全卷匹配）。'); return }
  console.log(`# 考点候选（${paper || '全卷'}，2-gram 相似度；需用户确认）`)
  console.log('')
  for (const c of list) {
    console.log(`- **${c.name}**（kpId:${c.kp}）相似度 ${c.sim}%${c.conf ? `，置信度 ${c.conf}%` : ''} — 样例：${c.sample}`)
  }
  console.log('')
  console.log('top1 与 top2 差距小（置信度低）时，应向用户确认主考点，再继续判定。')
}

function cmdOriginal(args) {
  const state = loadState(resolveStatePath(args))
  const paper = readPaper(args, state)
  const text = readQueryText(args)
  const pv = practiceValueOf(text, paper)
  if (args.json) { console.log(JSON.stringify({ paper: paper || null, ...pv }, null, 2)); return }
  if (!pv) { console.log('题干太短，无法判定。'); return }
  console.log(`# ${pv.title}`)
  console.log('')
  console.log(pv.desc)
  console.log('')
  console.log(`- 最接近真题：id:${pv.qid} · ${pv.label} · 考点：${pv.kpName}`)
  console.log(`- 相似度：${pv.sim}%（≥55% 判为原题/轻微变式；≥34% 同考法值得刷；≥23% 考法存疑；<23% 真题不考）`)
  console.log(`- 该考点热度：近六年 ${pv.n6} 次 / 2009 年以来 ${pv.total} 次`)
  console.log('')
  console.log('查看原题详情：node scripts/qbank.mjs show --id ' + pv.qid)
}

function cmdJudge(args) {
  if (!args.kp) fail('缺少 --kp（考点名或 kpId）')
  const state = loadState(resolveStatePath(args))
  const paper = readPaper(args, state)
  if (!paper) fail('缺少 --paper（数学一 / 数学二 / 数学三）')
  const famN = args.fam === undefined ? null : Number(args.fam)
  if (famN !== null && (!Number.isInteger(famN) || famN < 0)) fail('--fam 需为非负整数（0 表示族外解法）')
  const result = judgeKp(String(args.kp), paper, famN)
  if (args.json) { console.log(JSON.stringify({ paper, ...result }, null, 2)); return }
  console.log(`# ${result.title}`)
  console.log('')
  if (result.desc) console.log(result.desc)
  if (result.heat) console.log(`\n热度：近六年 ${result.heat.n6} 次 ｜ 2009 年以来 ${result.heat.total} 次`)
  if (result.fams && result.fams.length) {
    console.log('\n## 标准思路族')
    for (const f of result.fams) console.log(`${f.n}. ${f.t}`)
    if (famN === null) console.log('\n选好思路后加 --fam <编号>（都不是用 --fam 0）重新判定。')
  }
}

function cmdIntake(args) {
  const state = loadState(resolveStatePath(args))
  const paper = readPaper(args, state)
  const text = readQueryText(args)
  const candidates = matchStem(text, paper)
  const pv = practiceValueOf(text, paper)
  const kpNode = candidates.length ? kpById().get(candidates[0].kp) : null
  const topKp = kpNode ? { kp: kpNode.id, name: kpNode.name, fams: ((kpNode.fam || {})[paperVol(paper)] || []).map((f) => ({ n: f.n, t: f.t })), heat: heatOf(kpNode, paperVol(paper)) } : null
  const result = {
    paper: paper || null,
    practiceValue: pv,
    candidates,
    topKp,
    masteryOptions: [
      { value: 1.0, key: 'solo', label: '独立做出' },
      { value: 0.6, key: 'hint', label: '提示后做出' },
      { value: 0.2, key: 'read', label: '看答案才懂' },
      { value: 0.0, key: 'none', label: '还是不会' },
    ],
    nextSteps: '确认考点与思路族后：study.mjs record --qid <题目id> --mastery <1.0|0.6|0.2|0.0> --mode intake；或 cards.mjs add 记知识卡',
  }
  if (args.json) { console.log(JSON.stringify(result, null, 2)); return }
  console.log('# 记一道题 · 识别结果')
  console.log('')
  if (pv) {
    console.log(`## 刷题价值：${pv.title}`)
    console.log(pv.desc)
    console.log('')
  }
  if (candidates.length) {
    console.log('## 考点候选（需确认）')
    for (const c of candidates) console.log(`- ${c.name}（${c.kp}）相似度 ${c.sim}%${c.conf ? `，置信度 ${c.conf}%` : ''}`)
    console.log('')
  }
  if (topKp) {
    console.log(`## 主考点「${topKp.name}」热度与标准思路（${paper || '全卷'}）`)
    console.log(`- 近六年 ${topKp.heat.n6} 次 / 2009 年以来 ${topKp.heat.total} 次`)
    for (const f of topKp.fams) console.log(`${f.n}. ${f.t}`)
    console.log('')
  }
  console.log('## 掌握度（四档行为事实，选定后记录）')
  for (const m of result.masteryOptions) console.log(`- ${m.value} ${m.label}`)
  console.log('')
  console.log('记录：node scripts/study.mjs record --qid <原题 id> --mastery <0|0.2|0.6|1> --mode intake')
  console.log('找不到原题时：cards.mjs add --type wrong --title ... 记入知识卡 / 错题本')
}

function cmdAssess(args) {
  const state = loadState(resolveStatePath(args))
  const paper = normalizePaper(args.paper) || state.profile?.paper
  if (!paper) fail('缺少 --paper（数学一 / 数学二 / 数学三）')
  const tags = args.tags ? String(args.tags).split(/[,，]/).map((s) => s.trim()).filter(Boolean) : []
  const fidelity = args.fidelity ? String(args.fidelity).split(/[,，]/).map((x) => Number(x.trim())) : []
  if (fidelity.length !== 6 || fidelity.some((x) => x !== 0 && x !== 1)) fail('--fidelity 需为 6 位 0/1，例如 1,1,1,1,1,1')
  const veto = args.veto ? String(args.veto).split(/[,，]/).map((s) => s.trim()).filter(Boolean) : []
  const opts = {
    paper, tags, fidelity, veto,
    level: args.level,
    transfer: args.transfer === undefined ? undefined : (['high', 'mid', 'low'].includes(args.transfer) ? args.transfer : Number(args.transfer)),
    format: args.format,
    minutes: args.minutes,
    personal: args.personal,
    band: args.band,
  }
  const result = assessValue(opts)
  if (args.json) { console.log(JSON.stringify(result, null, 2)); return }
  const verdictLabel = { worth: '值得做', optional: '可选', skip: '不值得做' }[result.verdict] || result.verdict
  console.log(`# 结论：${verdictLabel}`)
  console.log('')
  console.log(result.reason)
  console.log('')
  console.log(`- 收益 R：${result.R} ｜ 预计耗时 C：${result.C} 分钟 ｜ 性价比 R/C：${result.value} ｜ 每 10 分钟收益：${result.per10}`)
  console.log(`- 贴近度：${Math.round(result.fidelity * 6)}/6（启发式，可复核、可推翻）${result.veto.length ? ` ｜ 否决：${result.veto.join('、')}` : ''}${result.conflictWithFact ? ' ｜ ⚠️ 与真题相似度事实层存在冲突，以事实层为准' : ''}`)
  console.log(`- 五维：层级 ${result.scores.mastery} / 科目占比 ${result.scores.coverage} / 贴近度 ${result.scores.fidelity} / 迁移 ${result.scores.transfer} / 个人增益 ${result.scores.personal}`)
  if (result.disclaimer) console.log(`\n${result.disclaimer}`)
}

function toggleInMap(state, key, paper, qid, remove) {
  const current = Array.isArray(state[key][paper]) ? state[key][paper] : []
  const nextList = remove ? current.filter((x) => x !== qid) : [...new Set([...current, qid])]
  return { ...state, [key]: { ...state[key], [paper]: nextList } }
}

function cmdFav(args) {
  const statePath = resolveStatePath(args)
  const state = loadState(statePath)
  const bank = loadBank()
  if (!args.id) fail('缺少 --id')
  const q = findQuestion(bank, args.id)
  const next = toggleInMap(state, 'favs', q.paper, q.id, !!args.remove)
  saveState(statePath, next)
  console.log(args.remove ? `已取消收藏 id:${q.id}（${citeQuestion(bank, q)}）` : `已收藏 id:${q.id}（${citeQuestion(bank, q)}）`)
}

function cmdWrong(args) {
  const statePath = resolveStatePath(args)
  const state = loadState(statePath)
  const bank = loadBank()
  if (!args.id) fail('缺少 --id')
  const q = findQuestion(bank, args.id)
  const next = toggleInMap(state, 'wrongBook', q.paper, q.id, !!args.remove)
  saveState(statePath, next)
  console.log(args.remove ? `已移出错题本 id:${q.id}（${citeQuestion(bank, q)}）` : `已加入错题本 id:${q.id}（${citeQuestion(bank, q)}）`)
}

function cmdListBook(args, key, label) {
  const state = loadState(resolveStatePath(args))
  const bank = loadBank()
  const paper = normalizePaper(args.paper)
  const papers = paper ? [paper] : ['数学一', '数学二', '数学三']
  const rows = []
  for (const p of papers) for (const id of state[key][p] || []) {
    const q = bank.questions.find((x) => x.id === id && x.paper === p) || bank.questions.find((x) => x.id === id)
    if (q) rows.push(q)
  }
  // 同一道题可能出现在多套试卷（同 id），按 id 去重只列一条；出处列出全部卷别·题号
  const uniqueRows = dedupeById(bank, rows, paper || papers[0])
  if (args.json) { console.log(JSON.stringify({ paper: paper || '全卷', label, count: uniqueRows.length, questions: uniqueRows.map((q) => ({ id: q.id, year: q.year, paper: q.paper, no: q.no, occurrences: occurrencesOf(bank, q), cite: citeQuestion(bank, q), type: q.type, kp: q.kp, stem: q.stem })) }, null, 2)); return }
  if (!uniqueRows.length) { console.log(`${label}为空。`); return }
  console.log(`# ${label}（${paper || '全卷'} · ${uniqueRows.length} 题）`)
  console.log('')
  for (const q of uniqueRows) console.log(`- id:${q.id} · ${citeQuestion(bank, q)} · ${q.type} · ${q.kp} — ${String(q.stem || '').replace(/\s+/g, ' ').slice(0, 40)}`)
}

const COMMANDS = {
  stats: cmdStats, browse: cmdBrowse, show: cmdShow, match: cmdMatch, original: cmdOriginal,
  judge: cmdJudge, intake: cmdIntake, assess: cmdAssess,
  fav: cmdFav, wrong: cmdWrong,
  favs: (args) => cmdListBook(args, 'favs', '收藏'),
  wrongs: (args) => cmdListBook(args, 'wrongBook', '错题本'),
}

function main() {
  const [cmd, ...rest] = process.argv.slice(2)
  if (!cmd || cmd === '--help' || cmd === '-h' || cmd === 'help') { console.log(HELP); return }
  if (!COMMANDS[cmd]) fail(`未知子命令：${cmd}。运行 node scripts/qbank.mjs --help`)
  const args = parseArgs(rest, {
    value: ['--state', '--paper', '--year', '--chapter', '--kp', '--type', '--limit', '--id', '--text', '--query-file', '--top', '--fam', '--tags', '--fidelity', '--transfer', '--level', '--format', '--minutes', '--veto', '--personal', '--band'],
    flags: ['--json', '--remove'],
  })
  if (args.help) { console.log(HELP); return }
  COMMANDS[cmd](args)
}

main()

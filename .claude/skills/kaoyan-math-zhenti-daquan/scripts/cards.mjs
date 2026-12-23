#!/usr/bin/env node
/**
 * 考研数学第二大脑 · 知识卡与今日复习 CLI（迁移自小程序 utils/cards.js + 复习页）
 *
 * 五类知识卡：wrong 错题 / concept 知识点 / method 方法 / formula 公式 / assessment 题评
 * 间隔：1 / 3 / 7 / 15 / 30 / 60 天；答对（ok）升级，答错（again）归零。
 * 题评卡（assessment）不进复习清单，不占复习位。
 * 清单按「错因聚类 → 章节（首标签）→ 难度」排序，优先安排「思路缺失」「概念不清」。
 *
 * 用法：node scripts/cards.mjs <add|list|show|due|done|remove|stats|export> [options]
 */
import {
  parseArgs, resolveStatePath, loadState, saveState, dateStr, fail,
} from './lib_qbank.mjs'

const HELP = `考研数学第二大脑 · 知识卡 / 今日复习（Node 18+，零依赖）

  add    --type wrong|concept|method|formula|assessment --title "..." [--tags H2.3,H8]
         [--error-type 思路缺失|概念不清|计算失误|审题错误|公式记错] [--source "..."] [--difficulty 1-5]
         [--era post2021|pre2021] [--exam-type 数一|数二|数三] [--body "正文（按模板分节可写成 节名：内容；...）"]
         [--migration "迁移规则"] [--reward 72] [--value 4.8] [--verdict 值得做]
  list   [--type ..] [--tag H2.3] [--error-type ..] [--text 关键字] [--limit 20] [--json]
  show   --id 20261223-001 [--json]
  due    [--limit 20] [--today YYYY-MM-DD] [--json]   今日到期（含逾期），按错因聚类→章节→难度
  done   --id 20261223-001 --result ok|again [--today YYYY-MM-DD] [--json]
  remove --id 20261223-001
  stats  [--json]                                     错因分布 / 类型分布 / 连续答错
  export --id 20261223-001                           导出 Markdown（frontmatter + 正文骨架）

通用：--state <文件>（默认 ~/.kaoyan-math-study/state.json 或 $KAOYAN_STATE）`

const TYPES = ['wrong', 'concept', 'method', 'formula', 'assessment']
const TYPE_NAMES = { wrong: '错题', concept: '知识点', method: '方法', formula: '公式', assessment: '题评' }
const ERROR_TYPES = ['思路缺失', '概念不清', '计算失误', '审题错误', '公式记错']
const ERROR_RANK = { 思路缺失: 0, 概念不清: 1, 计算失误: 2, 审题错误: 3, 公式记错: 4 }
const ERAS = ['post2021', 'pre2021']
const INTERVALS = [1, 3, 7, 15, 30, 60]
const SUGGEST_MINUTES = [0, 3, 5, 8, 12, 15]
const TAG_RE = /^[HLP]\d+(?:\.\d+)?$/i

const BODY_SECTIONS = {
  wrong: ['题干要点', '我的做法卡点', '正解关键', '错因归因', '迁移规则', '关联'],
  concept: ['精确表述', '适用条件与反例', '与相邻考点的边界', '常考问法', '我的易错点'],
  method: ['适用信号', '步骤（可执行）', '失效情形', '代表性真题', '关联错题'],
  formula: ['公式', '成立条件 / 收敛域', '记忆锚点', '高频误用'],
  assessment: ['题干要点', '考点拆分', '评分明细', '结论与依据', '替代建议 / 处置', '关联'],
}

function today() {
  return dateStr()
}

function addDays(day, n) {
  const [y, m, d] = day.split('-').map(Number)
  return dateStr(new Date(y, m - 1, d + n).getTime())
}

function normalizeTags(raw) {
  if (!raw) return []
  const arr = Array.isArray(raw) ? raw : String(raw).split(/[,，、\s]+/)
  return [...new Set(arr.map((t) => String(t).trim()).filter(Boolean))]
}

function diffValue(v) {
  const n = parseInt(v, 10)
  return n >= 1 && n <= 5 ? n : 3
}

function makeId(day, list) {
  const prefix = day.replace(/-/g, '')
  const re = new RegExp(`^${prefix}-(\\d{3})$`)
  let max = 0
  for (const c of list) {
    const m = re.exec(String(c.id || ''))
    if (m) max = Math.max(max, Number(m[1]))
  }
  return `${prefix}-${String(max + 1).padStart(3, '0')}`
}

function parseBody(type, raw) {
  const sections = BODY_SECTIONS[type] || []
  const out = Object.fromEntries(sections.map((k) => [k, '']))
  if (!raw) return out
  const text = String(raw)
  // 支持「节名：内容」逐行写法；未带节名的内容放入第一节
  const lines = text.split('\n')
  let current = sections[0]
  let matched = false
  for (const line of lines) {
    const m = /^([^：:]{2,12})[：:]\s*(.*)$/.exec(line)
    if (m && sections.includes(m[1].trim())) {
      current = m[1].trim()
      matched = true
      out[current] = (out[current] ? out[current] + '\n' : '') + m[2]
    } else {
      out[current] = (out[current] ? out[current] + '\n' : '') + line
    }
  }
  if (!matched) {
    return { ...out, [sections[0]]: text }
  }
  return out
}

function priorityOf(card) {
  if (card.type !== 'wrong') return 5
  const r = ERROR_RANK[card.error_type]
  return r === undefined ? 4 : r
}

function firstTag(card) {
  return (card.tags && card.tags[0]) || '待补'
}

function dueCards(state, day) {
  return state.cards
    .filter((c) => c.type !== 'assessment' && c.next_review && c.next_review <= day)
    .sort((a, b) => {
      const d = priorityOf(a) - priorityOf(b)
      if (d) return d
      const t = firstTag(a).localeCompare(firstTag(b), 'zh-CN')
      if (t) return t
      const diff = diffValue(b.difficulty) - diffValue(a.difficulty)
      if (diff) return diff
      return String(a.id).localeCompare(String(b.id))
    })
}

function validate(card) {
  const issues = []
  if (!card.title || card.title === '待补') issues.push('标题待补')
  if (card.type === 'wrong') {
    if (!String(card.migration || '').trim()) issues.push('没有迁移规则的错题卡视为未完成')
    if (!card.error_type || card.error_type === '待补') issues.push('错因待补')
  }
  const bad = card.tags.filter((t) => !TAG_RE.test(t))
  if (bad.length) issues.push(`标签格式待核对：${bad.join('、')}（应为 H2.3 / L5 / P7 形式）`)
  return issues
}

function cmdAdd(args) {
  const statePath = resolveStatePath(args)
  const state = loadState(statePath)
  const type = args.type
  if (!TYPES.includes(type)) fail(`--type 须为 ${TYPES.join('/')}`)
  if (!args.title) fail('缺少 --title')
  if (args.errorType && !ERROR_TYPES.includes(args.errorType)) fail(`--error-type 须为 ${ERROR_TYPES.join('/')}`)
  if (args.era && !ERAS.includes(args.era)) fail(`--era 须为 ${ERAS.join(' / ')}`)
  const day = args.today || today()
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) fail('--today 需为 YYYY-MM-DD')
  const tags = normalizeTags(args.tags)
  const body = parseBody(type, args.body)
  const migration = String(args.migration || body['迁移规则'] || '').trim()
  if (type === 'wrong') body['迁移规则'] = migration
  const card = {
    id: makeId(day, state.cards),
    type,
    title: String(args.title).trim(),
    tags,
    error_type: args.errorType || (type === 'wrong' ? '待补' : ''),
    source: args.source || '待补',
    era: args.era || 'post2021',
    difficulty: diffValue(args.difficulty),
    exam_type: args.examType || state.profile?.paper || '待补',
    created: day,
    last_review: '',
    level: 0,
    next_review: type === 'assessment' ? '' : day,
    migration,
    body,
    reward: args.reward !== undefined ? Number(args.reward) : null,
    value: args.value !== undefined ? Number(args.value) : null,
    verdict: args.verdict || null,
  }
  const nextState = { ...state, cards: [...state.cards, card] }
  saveState(statePath, nextState)
  const issues = validate(card)
  if (args.json) { console.log(JSON.stringify({ card, issues }, null, 2)); return }
  console.log(`已新增${TYPE_NAMES[type]}卡 ${card.id}：${card.title}`)
  if (type === 'assessment') console.log('题评卡不进复习清单，只作题源校准记录。')
  else console.log(`下次复习：${card.next_review}（新卡 level 0）`)
  if (issues.length) console.log(`待完善：${issues.join('；')}`)
}

function cmdList(args) {
  const state = loadState(resolveStatePath(args))
  const limit = args.limit === undefined ? 20 : Number(args.limit)
  if (!Number.isInteger(limit) || limit < 1 || limit > 200) fail('--limit 需为 1–200 的整数')
  const text = args.text ? String(args.text).trim().toLowerCase() : ''
  let list = state.cards.filter((c) => {
    if (args.type && c.type !== args.type) return false
    if (args.tag && !(c.tags || []).includes(args.tag)) return false
    if (args.errorType && c.error_type !== args.errorType) return false
    if (text) {
      const hay = [c.title, c.source, c.error_type, (c.tags || []).join(' '), JSON.stringify(c.body || {}), c.migration].join(' ').toLowerCase()
      if (!hay.includes(text)) return false
    }
    return true
  })
  list = list.slice().sort((a, b) => String(b.created).localeCompare(String(a.created)) || String(b.id).localeCompare(String(a.id)))
  const shown = list.slice(0, limit)
  if (args.json) { console.log(JSON.stringify({ total: list.length, cards: shown }, null, 2)); return }
  if (!shown.length) { console.log('没有匹配的知识卡。'); return }
  console.log(`# 知识卡列表（${shown.length}/${list.length}）`)
  console.log('')
  console.log('| id | 类型 | 标题 | 标签 | 错因 | 难度 | 下次复习 | level |')
  console.log('|---|---|---|---|---|---|---|---|')
  for (const c of shown) {
    console.log(`| ${c.id} | ${TYPE_NAMES[c.type] || c.type} | ${c.title} | ${(c.tags || []).join(', ') || '—'} | ${c.error_type || '—'} | ${c.difficulty} | ${c.next_review || '不进复习'} | ${c.level || 0} |`)
  }
}

function cmdShow(args) {
  const state = loadState(resolveStatePath(args))
  if (!args.id) fail('缺少 --id')
  const card = state.cards.find((c) => c.id === args.id)
  if (!card) fail(`找不到知识卡 ${args.id}`)
  if (args.json) { console.log(JSON.stringify(card, null, 2)); return }
  console.log(`# ${card.title}（${card.id} · ${TYPE_NAMES[card.type]}）`)
  console.log('')
  console.log(`- 标签：${(card.tags || []).join(', ') || '—'} ｜ 错因：${card.error_type || '—'} ｜ 难度：${card.difficulty} ｜ 来源：${card.source || '—'}`)
  console.log(`- 创建：${card.created} ｜ level：${card.level || 0} ｜ 上次复习：${card.last_review || '—'} ｜ 下次复习：${card.next_review || '不进复习'}`)
  if (card.migration) console.log(`- 迁移规则：${card.migration}`)
  for (const [k, v] of Object.entries(card.body || {})) {
    if (v) console.log(`\n## ${k}\n${v}`)
  }
  const issues = validate(card)
  if (issues.length) console.log(`\n待完善：${issues.join('；')}`)
}

function cmdDue(args) {
  const state = loadState(resolveStatePath(args))
  const day = args.today || today()
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) fail('--today 需为 YYYY-MM-DD')
  const limit = args.limit === undefined ? 20 : Number(args.limit)
  if (!Number.isInteger(limit) || limit < 1 || limit > 200) fail('--limit 需为 1–200 的整数')
  const list = dueCards(state, day).slice(0, limit)
  if (args.json) { console.log(JSON.stringify({ today: day, count: list.length, cards: list.map((c) => ({ ...c, minutes: SUGGEST_MINUTES[diffValue(c.difficulty)] })) }, null, 2)); return }
  if (!list.length) { console.log(`今天（${day}）没有到期复习卡。`); return }
  console.log(`# 今日复习（${day} · ${list.length} 张）`)
  console.log('')
  console.log('按「错因聚类 → 章节 → 难度」排序；建议用时为估算值，按自己情况调整。')
  console.log('')
  for (const c of list) {
    const mins = SUGGEST_MINUTES[diffValue(c.difficulty)]
    console.log(`- **${c.id}** [${TYPE_NAMES[c.type]}${c.error_type ? ' · ' + c.error_type : ''} · ${difficultyStars(c.difficulty)} · 建议 ${mins} 分钟] ${c.title}${c.migration ? ` — 迁移：${c.migration}` : ''}`)
  }
  console.log('')
  console.log('复习完：node scripts/cards.mjs done --id <id> --result ok|again')
}

function difficultyStars(d) {
  const n = diffValue(d)
  return '★'.repeat(n) + '☆'.repeat(5 - n)
}

function cmdDone(args) {
  const state = loadState(resolveStatePath(args))
  if (!args.id) fail('缺少 --id')
  if (!['ok', 'again'].includes(args.result)) fail('--result 须为 ok 或 again')
  const day = args.today || today()
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) fail('--today 需为 YYYY-MM-DD')
  const idx = state.cards.findIndex((c) => c.id === args.id)
  if (idx === -1) fail(`找不到知识卡 ${args.id}`)
  const card = state.cards[idx]
  const ok = args.result === 'ok'
  const level = ok ? Math.min(INTERVALS.length, (Number(card.level) || 0) + 1) : 0
  const nextReview = ok ? addDays(day, INTERVALS[level - 1]) : day
  const updated = { ...card, level, last_review: day, next_review: nextReview, updated: day }
  const cards = state.cards.slice()
  cards[idx] = updated
  saveState(resolveStatePath(args), { ...state, cards })
  if (args.json) { console.log(JSON.stringify(updated, null, 2)); return }
  console.log(`已复习 ${card.id}「${card.title}」：${ok ? '记住（ok）' : '忘记（again）'}，level ${level}，下次复习 ${nextReview}${ok ? `（间隔 ${INTERVALS[level - 1]} 天）` : '（今日重来）'}。`)
}

function cmdRemove(args) {
  const state = loadState(resolveStatePath(args))
  if (!args.id) fail('缺少 --id')
  const card = state.cards.find((c) => c.id === args.id)
  if (!card) fail(`找不到知识卡 ${args.id}`)
  const next = { ...state, cards: state.cards.filter((c) => c.id !== args.id) }
  saveState(resolveStatePath(args), next)
  console.log(`已删除 ${args.id}「${card.title}」。`)
}

function cmdStats(args) {
  const state = loadState(resolveStatePath(args))
  const cards = state.cards
  const byType = Object.fromEntries(TYPES.map((t) => [t, 0]))
  const byError = Object.fromEntries(ERROR_TYPES.map((e) => [e, 0]))
  let dueToday = 0
  const day = args.today || today()
  for (const c of cards) {
    byType[c.type] = (byType[c.type] || 0) + 1
    if (c.type === 'wrong' && byError[c.error_type] !== undefined) byError[c.error_type]++
    if (c.type !== 'assessment' && c.next_review && c.next_review <= day) dueToday++
  }
  const stuck = cards.filter((c) => c.last_review && c.level === 0).map((c) => ({ id: c.id, title: c.title }))
  const summary = { total: cards.length, byType, byError, dueToday, stuck }
  if (args.json) { console.log(JSON.stringify(summary, null, 2)); return }
  console.log(`# 知识卡统计（共 ${cards.length} 张，今日到期 ${dueToday} 张）`)
  console.log('')
  console.log(`- 类型：${TYPES.map((t) => `${TYPE_NAMES[t]} ${byType[t]}`).join('，')}`)
  const errTotal = Object.values(byError).reduce((s, n) => s + n, 0)
  if (errTotal) console.log(`- 错因分布：${ERROR_TYPES.map((e) => `${e} ${byError[e]}（${Math.round((byError[e] / errTotal) * 100)}%）`).join('，')}`)
  console.log(`- 反复卡住：${stuck.length ? stuck.slice(0, 8).map((c) => c.title).join('、') : '暂无'}`)
}

function yamlVal(v) {
  if (v === null || v === undefined || v === '') return 'null'
  if (typeof v === 'number') return String(v)
  return JSON.stringify(String(v))
}

function cmdExport(args) {
  const state = loadState(resolveStatePath(args))
  if (!args.id) fail('缺少 --id')
  const card = state.cards.find((c) => c.id === args.id)
  if (!card) fail(`找不到知识卡 ${args.id}`)
  const fmKeys = ['id', 'type', 'title', 'tags', 'error_type', 'source', 'era', 'difficulty', 'exam_type', 'created', 'last_review', 'level', 'next_review', 'reward', 'value', 'verdict']
  const lines = ['---']
  for (const k of fmKeys) {
    if (k === 'tags') lines.push(`tags: [${(card.tags || []).map((t) => yamlVal(t)).join(', ')}]`)
    else lines.push(`${k}: ${yamlVal(card[k])}`)
  }
  lines.push('---', '', `# ${card.title}`, '')
  for (const [k, v] of Object.entries(card.body || {})) {
    lines.push(`## ${k}`, '', v || '待补', '')
  }
  console.log(lines.join('\n'))
}

const COMMANDS = { add: cmdAdd, list: cmdList, show: cmdShow, due: cmdDue, done: cmdDone, remove: cmdRemove, stats: cmdStats, export: cmdExport }

function main() {
  const [cmd, ...rest] = process.argv.slice(2)
  if (!cmd || cmd === '--help' || cmd === '-h' || cmd === 'help') { console.log(HELP); return }
  if (!COMMANDS[cmd]) fail(`未知子命令：${cmd}。运行 node scripts/cards.mjs --help`)
  const args = parseArgs(rest, {
    value: ['--state', '--type', '--title', '--tags', '--error-type', '--source', '--difficulty', '--era', '--exam-type', '--body', '--migration', '--reward', '--value', '--verdict', '--id', '--result', '--today', '--limit', '--tag', '--text'],
    flags: ['--json'],
  })
  if (args.help) { console.log(HELP); return }
  COMMANDS[cmd](args)
}

main()

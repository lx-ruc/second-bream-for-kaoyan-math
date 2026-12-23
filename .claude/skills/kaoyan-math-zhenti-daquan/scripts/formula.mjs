#!/usr/bin/env node
/**
 * 考研数学第二大脑 · 公式随身看 CLI（迁移自小程序 packageFormula 翻卡）
 *
 * 三种用法对应小程序三个模式：
 *   list   清单：按章折叠/搜索，用于「我知道要查哪条」
 *   next   背记：到期优先队列（今日到期在前，其后是没评价过的新卡）；--quick 快翻：按章顺序全量过，不写进度
 *   rate   翻面后三档自评：forgot 忘了 / vague 模糊 / known 记得；间隔 1/3/7/15/30 天
 *
 * 数据：data/formulas.json（512 张公式卡，含 LaTeX、注解、适用卷别与考点）
 * 用法：node scripts/formula.mjs <list|show|next|rate|stats> [options]
 */
import {
  parseArgs, resolveStatePath, loadState, saveState, dateStr, fail, normalizePaper,
} from './lib_qbank.mjs'
import { loadData } from './lib_extra.mjs'

const HELP = `考研数学第二大脑 · 公式随身看（Node 18+，零依赖）

  list  [--paper 数学二] [--part 高等数学] [--chapter 关键字] [--search 关键字] [--json]
  show  --id f_xxx [--json]
  next  [--paper 数学二] [--n 10] [--quick] [--with-answer] [--json]
        背记队列：到期优先 → 新卡；--quick 快翻（按章顺序，不写进度）
  rate  --id f_xxx --choice forgot|vague|known [--today YYYY-MM-DD] [--json]
        三档自评：known 记得（一次写对）/ vague 模糊（想起一半）/ forgot 忘了
  stats [--paper 数学二] [--json]

通用：--state <文件>（默认 ~/.kaoyan-math-study/state.json 或 $KAOYAN_STATE）`

const INTERVALS = [1, 3, 7, 15, 30]
const CHOICES = {
  forgot: { label: '忘了', hint: '完全想不起来' },
  vague: { label: '模糊', hint: '想得起一半，写出来有错' },
  known: { label: '记得', hint: '一次写对' },
}

function pad(n) {
  return n < 10 ? `0${n}` : String(n)
}

function addDays(day, n) {
  const [y, m, d] = day.split('-').map(Number)
  return dateStr(new Date(y, m - 1, d + n).getTime())
}

function levelOf(record) {
  const v = record && Number(record.level)
  if (!Number.isFinite(v) || v < 0) return 0
  return Math.min(Math.floor(v), INTERVALS.length)
}

function intervalOf(level) {
  return INTERVALS[Math.min(Math.max(level, 1), INTERVALS.length) - 1]
}

/** 自评推进（不可变）：返回新的单条进度记录。 */
function gradeFormula(record, choice, today) {
  if (!CHOICES[choice]) fail(`未知自评档位：${choice}（可选 forgot / vague / known）`)
  const prev = levelOf(record)
  let next
  if (choice === 'known') next = Math.min(prev + 1, INTERVALS.length)
  else if (choice === 'vague') next = Math.max(prev, 1)
  else next = 1
  return { level: next, due: addDays(today, intervalOf(next)), last: today, lastChoice: choice }
}

/** 当前卷的公式卡按章节顺序排列。 */
function entriesForPaper(paper, showOther = false) {
  const data = loadData('formulas.json')
  const order = data.paperChapters[paper] || []
  const keyOf = (part, chapter) => `${part}::${chapter}`
  const byKey = new Map()
  for (const ch of data.chapters) byKey.set(keyOf(ch.part, ch.chapter), ch)
  const out = []
  const seen = new Set()
  for (const c of order) {
    const k = keyOf(c.part, c.chapter)
    const ch = byKey.get(k)
    if (!ch || seen.has(k)) continue
    seen.add(k)
    for (const e of ch.entries) {
      if (!showOther && !e.papers.includes(paper)) continue
      out.push({ ...e, part: ch.part, chapter: ch.chapter })
    }
  }
  return out
}

function allEntriesForPaper(paper) {
  // 清单用：当前卷返回该卷章节的全部卡，不限制 papers 字段（公式可跨卷通用）
  return entriesForPaper(paper, true)
}

function formatCard(entry, { withAnswer = false } = {}) {
  const lines = []
  lines.push(`### ${entry.title}（${entry.part} · ${entry.chapter} · id:${entry.id}）`)
  lines.push('')
  if (withAnswer) {
    lines.push('```latex')
    lines.push(entry.latex || '')
    lines.push('```')
    if (entry.note) {
      lines.push('')
      lines.push(`注解：${entry.note}`)
    }
    if (entry.kps && entry.kps.length) lines.push(`相关考点：${entry.kps.join('、')}（适用：${(entry.papers || []).join('、')}）`)
  }
  return lines.join('\n')
}

function cmdList(args) {
  const state = loadState(resolveStatePath(args))
  const paper = normalizePaper(args.paper) || state.profile?.paper
  if (!paper) fail('缺少 --paper（数学一 / 数学二 / 数学三）')
  let entries = allEntriesForPaper(paper)
  if (args.part) entries = entries.filter((e) => e.part.includes(args.part))
  if (args.chapter) entries = entries.filter((e) => e.chapter.includes(args.chapter) || e.chapter.includes('、' + args.chapter))
  if (args.search) {
    const kw = String(args.search).trim()
    entries = entries.filter((e) => e.title.includes(kw) || (e.note || '').includes(kw) || (e.latex || '').includes(kw))
  }
  if (args.json) {
    console.log(JSON.stringify({ paper, count: entries.length, entries }, null, 2))
    return
  }
  if (!entries.length) {
    console.log('没有匹配的公式卡。去掉筛选条件或换 --search 关键字重试。')
    return
  }
  console.log(`# 公式清单（${paper} · 共 ${entries.length} 条${args.search ? ` · 搜索「${args.search}」` : ''}）`)
  console.log('')
  let current = ''
  for (const e of entries) {
    const key = `${e.part} · ${e.chapter}`
    if (key !== current) {
      current = key
      console.log(`\n## ${key}`)
    }
    console.log(`- **${e.title}**（id:${e.id}${(e.papers || []).includes(paper) ? '' : `，适用 ${(e.papers || []).map((p) => p.replace('数学', '数')).join('/')}`}）`)
  }
  console.log('')
  console.log('查看公式与注解：node scripts/formula.mjs show --id <id>')
}

function cmdShow(args) {
  const data = loadData('formulas.json')
  if (!args.id) fail('缺少 --id')
  let found = null
  let chapter = null
  for (const ch of data.chapters) {
    for (const e of ch.entries) {
      if (e.id === args.id || e.title === args.id) {
        found = e
        chapter = ch
        break
      }
    }
    if (found) break
  }
  if (!found) fail(`找不到公式卡：${args.id}（用 formula.mjs list --search 关键字 查 id）`)
  if (args.json) {
    console.log(JSON.stringify({ ...found, part: chapter.part, chapter: chapter.chapter }, null, 2))
    return
  }
  console.log(`# ${found.title}`)
  console.log('')
  console.log(`- 章节：${chapter.part} · ${chapter.chapter}`)
  console.log(`- 适用：${(found.papers || []).join('、')}`)
  console.log(`- 相关考点：${(found.kps || []).join('、') || '—'}`)
  console.log(`- id：${found.id}`)
  console.log('')
  console.log('```latex')
  console.log(found.latex || '')
  console.log('```')
  if (found.note) {
    console.log('')
    console.log(found.note)
  }
}

function cmdNext(args) {
  const statePath = resolveStatePath(args)
  const state = loadState(statePath)
  const paper = normalizePaper(args.paper) || state.profile?.paper
  if (!paper) fail('缺少 --paper（数学一 / 数学二 / 数学三）')
  const n = args.n === undefined ? 10 : Number(args.n)
  if (!Number.isInteger(n) || n < 1 || n > 100) fail('--n 需为 1–100 的整数')
  const today = args.today || dateStr()
  if (args.today && !/^\d{4}-\d{2}-\d{2}$/.test(args.today)) fail('--today 需为 YYYY-MM-DD')
  const entries = entriesForPaper(paper, false)
  const records = state.formulas || {}

  let queue
  let meta
  if (args.quick) {
    queue = entries
    meta = { quick: true }
  } else {
    const due = []
    const fresh = []
    const later = []
    entries.forEach((e, i) => {
      const rec = records[e.id]
      if (!rec) fresh.push(e)
      else if (rec.due <= today) due.push({ e, due: rec.due, i })
      else later.push(e)
    })
    due.sort((a, b) => (a.due === b.due ? a.i - b.i : a.due < b.due ? -1 : 1))
    queue = [...due.map((d) => d.e), ...fresh]
    meta = { dueCount: due.length, freshCount: fresh.length, laterCount: later.length, nextDue: later.reduce((min, e) => { const d = records[e.id]?.due; return d && (!min || d < min) ? d : min }, '') }
  }
  const picked = queue.slice(0, n)
  if (args.json) {
    console.log(JSON.stringify({ paper, today, count: picked.length, ...meta, cards: picked.map((e) => ({ id: e.id, title: e.title, part: e.part, chapter: e.chapter, latex: e.latex, note: e.note, level: records[e.id] ? levelOf(records[e.id]) : 0, due: records[e.id]?.due || null })) }, null, 2))
    return
  }
  if (!picked.length) {
    if (args.quick) console.log('这一卷没有公式卡。')
    else console.log(`今天没有到期公式卡（${paper}）。下一张到期：${meta.nextDue || '无'}；用 --quick 快翻或 formula.mjs list 直接看清单。`)
    return
  }
  if (args.quick) {
    console.log(`# 公式快翻（${paper} · 前 ${picked.length} 张 / 共 ${entries.length} 张；不计进度）`)
    console.log('')
  } else {
    console.log(`# 公式背记队列（${paper} · ${picked.length} 张：到期 ${meta.dueCount} + 新卡 ${meta.freshCount}）`)
    console.log('')
    console.log('先只看标题自测回忆，再展开公式核对，最后用 `formula.mjs rate --id <id> --choice known|vague|forgot` 记自评。')
    console.log('')
  }
  picked.forEach((e, i) => {
    console.log(`## ${i + 1}. ${e.title}（${e.chapter} · id:${e.id}）`)
    console.log('')
    if (args.withAnswer) {
      console.log('```latex')
      console.log(e.latex || '')
      console.log('```')
      if (e.note) console.log(`\n注解：${e.note}`)
      console.log('')
    }
  })
  if (!args.withAnswer) console.log('展开答案：加 --with-answer，或 node scripts/formula.mjs show --id <id>')
}

function cmdRate(args) {
  const statePath = resolveStatePath(args)
  const state = loadState(statePath)
  if (!args.id) fail('缺少 --id')
  if (!args.choice) fail('缺少 --choice（forgot / vague / known）')
  const data = loadData('formulas.json')
  const exists = data.chapters.some((ch) => ch.entries.some((e) => e.id === args.id))
  if (!exists) fail(`找不到公式卡：${args.id}`)
  const today = args.today || dateStr()
  if (!/^\d{4}-\d{2}-\d{2}$/.test(today)) fail('--today 需为 YYYY-MM-DD')
  const prev = state.formulas[args.id]
  const next = gradeFormula(prev, args.choice, today)
  const nextState = { ...state, formulas: { ...state.formulas, [args.id]: next } }
  saveState(statePath, nextState)
  if (args.json) {
    console.log(JSON.stringify({ id: args.id, choice: args.choice, ...next }, null, 2))
    return
  }
  console.log(`已记录自评「${CHOICES[args.choice].label}」：level ${next.level}，下次复习 ${next.due}（间隔 ${intervalOf(next.level)} 天）。`)
}

function cmdStats(args) {
  const state = loadState(resolveStatePath(args))
  const paper = normalizePaper(args.paper) || state.profile?.paper
  if (!paper) fail('缺少 --paper（数学一 / 数学二 / 数学三）')
  const today = args.today || dateStr()
  const entries = entriesForPaper(paper, false)
  const records = state.formulas || {}
  const byLevel = new Array(INTERVALS.length + 1).fill(0)
  let graded = 0
  let dueToday = 0
  let fresh = 0
  for (const e of entries) {
    const rec = records[e.id]
    if (!rec) { fresh++; continue }
    graded++
    byLevel[levelOf(rec)]++
    if (rec.due <= today) dueToday++
  }
  const summary = { paper, total: entries.length, graded, fresh, dueToday, byLevel }
  if (args.json) { console.log(JSON.stringify(summary, null, 2)); return }
  console.log(`# 公式背记进度（${paper}）`)
  console.log('')
  console.log(`- 总卡数 ${entries.length}：已背 ${graded}，未开始 ${fresh}，今日到期 ${dueToday}`)
  console.log(`- 各档：新卡/归零 ${byLevel[0]}，1 天 ${byLevel[1]}，3 天 ${byLevel[2]}，7 天 ${byLevel[3]}，15 天 ${byLevel[4]}，30 天 ${byLevel[5]}`)
  console.log('')
  console.log(`下一步：node scripts/formula.mjs next --paper ${paper} --n 10`)
}

const COMMANDS = { list: cmdList, show: cmdShow, next: cmdNext, rate: cmdRate, stats: cmdStats }

function main() {
  const [cmd, ...rest] = process.argv.slice(2)
  if (!cmd || cmd === '--help' || cmd === '-h' || cmd === 'help') { console.log(HELP); return }
  if (!COMMANDS[cmd]) fail(`未知子命令：${cmd}。运行 node scripts/formula.mjs --help`)
  const args = parseArgs(rest, {
    value: ['--state', '--paper', '--part', '--chapter', '--search', '--id', '--n', '--choice', '--today'],
    flags: ['--json', '--quick', '--with-answer'],
  })
  if (args.help) { console.log(HELP); return }
  COMMANDS[cmd](args)
}

main()

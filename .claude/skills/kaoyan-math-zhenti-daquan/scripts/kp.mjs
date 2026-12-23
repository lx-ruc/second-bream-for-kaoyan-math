#!/usr/bin/env node
/**
 * 考研数学第二大脑 · 考点热度 / 考频 / 大纲考点树 CLI（迁移自小程序 engine + syllabus-tree + prior）
 *
 * 数据：
 *   data/kp-prior.json      考频先验综合分（F 频率 / D 难度 / S 综合 / hard 预估错误率）
 *   data/kp-tree.json       考点树（标准思路族 fam、出场题目 qs）
 *   data/kp-archive.json    1987–2008 逐题判定的考点出场统计
 *   data/prior.json         考频先验明细 239 行（章节/题型/考点/考频/难度/分值）
 *   data/syllabus.json      官方大纲章节与考试内容条目
 *   data/syllabus-kp-map.json 大纲原子考点 → 真题考点映射
 *   data/decade.json        40 年真题年份/题量聚合
 *
 * 用法：node scripts/kp.mjs <top|info|prior|outline|tree|decade> [options]
 */
import {
  parseArgs, normalizePaper, fail,
} from './lib_qbank.mjs'
import {
  loadData, loadKpTree, kpById, heatOf, archHeatOf, fullHeatOf, yearBars40, findKpNodes, kpPriorRows, VOL_NAME,
} from './lib_extra.mjs'

const HELP = `考研数学第二大脑 · 考点热度 / 考频 / 大纲（Node 18+，零依赖）

  top     [--paper 数学二] [--n 25] [--json]
          考频先验排行：S 综合分（F 频率 0.7 + D 难度 0.3），rank / hard 预估错误率 / py 年均题次
  info    <考点名或 kpId> [--paper 数学二] [--years] [--json]
          考点画像：近六年 n6 / 2009–2020 old / 1987–2008 arc 分段热度 + 逐年出场 + 标准思路族 + 出场真题
  prior   [--search 关键字] [--chapter 关键字] [--n 30] [--json]
          考频先验明细（章节 / 题型 / 考点 / 考频 / 难度 / 分值）
  outline [--paper 数学一] [--chapter H1] [--search 关键字] [--json]
          官方大纲章节与考试内容条目（按卷；含「考试要求」层级说明）
  tree    [--paper 数学一] [--chapter H1] [--kp 关键字] [--json]
          大纲四层树：章 → 原子考点 → 真题考点 → 标准思路 → 出场真题（严格按大纲原文，不互校热度）
  decade  [--json]
          40 年真题年份 / 题量聚合与「哪些年份有逐题考点标注」`

const VOL_EXAM = { '1': '数一', '2': '数二', '3': '数三' }
const EXAM_VOL = { 数一: '1', 数二: '2', 数三: '3' }

/* ---------------- 大纲原子考点 ---------------- */

function splitAtoms(text) {
  return String(text || '').split(/[；;]/).map((s) => s.trim()).filter(Boolean)
}

function buildAtoms() {
  const syl = loadData('syllabus.json')
  const out = []
  for (const c of syl.chapters || []) {
    const exams = (c.exams || []).slice()
    let seq = 0
    for (const entry of c.pointsCommon || []) {
      for (const text of splitAtoms(entry)) {
        seq += 1
        out.push({ id: `${c.code}-${seq}`, seq, code: c.code, text, kind: 'common', exam: exams })
      }
    }
    for (const v of ['1', '2', '3']) {
      const exam = VOL_EXAM[v]
      let s = 0
      for (const entry of (c.pointsByExam || {})[exam] || []) {
        for (const text of splitAtoms(entry)) {
          s += 1
          out.push({ id: `${c.code}-S${v}-${s}`, seq: s, code: c.code, text, kind: 'exam', exam: [exam] })
        }
      }
    }
  }
  return out
}

function mapKpIds(atomId, vol, kpIndex) {
  const map = loadData('syllabus-kp-map.json')
  const list = Array.isArray(map[atomId]) ? map[atomId] : []
  const seen = new Set()
  const out = []
  for (const item of list) {
    const m = String(item || '').match(/^([A-Za-z0-9]+)(?:@([123]))?$/)
    if (!m) continue
    if (m[2] && m[2] !== vol) continue
    if (!kpIndex.has(m[1]) || seen.has(m[1])) continue
    seen.add(m[1])
    out.push(m[1])
  }
  return out
}

/** 真题考点在某卷的视图：标准思路 fam + 该卷出场题目（按年份倒序）。 */
function kpView(node, vol) {
  if (!node || String(node.scope || '').indexOf(vol) < 0) return null
  const fams = ((node.fam || {})[vol] || []).map((f) => ({ n: f.n, t: f.t || '' }))
  const qs = (node.qs || [])
    .filter((q) => q && String(q[0]) === String(vol))
    .slice()
    .sort((a, b) => b[1] - a[1] || a[2] - b[2])
    .map((q) => ({ y: q[1], no: q[2], type: q[3], score: q[4] }))
  return { id: node.id, name: node.name || '', fams, qs }
}

/* ---------------- 子命令 ---------------- */

function cmdTop(args) {
  const paper = normalizePaper(args.paper)
  const n = args.n === undefined ? 25 : Number(args.n)
  if (!Number.isInteger(n) || n < 1 || n > 100) fail('--n 需为 1–100 的整数')
  const { rows, meta } = kpPriorRows(paper)
  const sorted = rows.slice().sort((a, b) => b.S - a.S).slice(0, n)
  if (args.json) {
    console.log(JSON.stringify({ paper: paper || null, meta, count: sorted.length, rows: sorted }, null, 2))
    return
  }
  console.log(`# 考频先验排行（${paper || '全卷'} · 综合分 S = 频率 F×${meta.w_freq} + 难度 D×${meta.w_diff}，共 ${rows.length} 个考点）`)
  console.log('')
  console.log('| 排名 | 考点 | 适用卷 | S 综合 | F 频率 | D 难度 | 预估错误率 | 年均题次 | 题行数 |')
  console.log('|---|---|---|---|---|---|---|---|---|')
  for (const r of sorted) {
    console.log(`| ${r.rank} | ${r.name}（${r.id}） | ${(r.scope || []).map((v) => VOL_NAME[v] || v).join('/')} | ${r.S} | ${r.F} | ${r.D} | ${(r.hard * 100).toFixed(1)}% | ${r.py} | ${r.nrow} |`)
  }
  console.log('')
  console.log('说明：F 来自历年真题考频统计，D 为难易度，S 是加权综合分；「预估错误率 hard」高表示该考点历年得分普遍偏低，适合优先投入。')
}

function cmdInfo(args) {
  const query = args._[0]
  if (!query) fail('缺少考点名或 kpId，例如：node scripts/kp.mjs info 变限积分 --paper 数学二')
  const paper = normalizePaper(args.paper)
  const vol = paper ? EXAM_VOL[paper] : null
  const kpIndex = kpById()
  const nodes = findKpNodes(query)
  if (!nodes.length) fail(`找不到考点「${query}」。可先跑 node scripts/kp.mjs top --paper ${paper || '数学二'} 或 find_similar.mjs --list-kps 查准确名称`)
  const picked = vol ? nodes.filter((nm) => String(nm.scope || '').includes(vol)) : nodes
  const targets = picked.length ? picked : nodes
  const results = targets.map((node) => {
    const heat = vol ? fullHeatOf(node, vol) : fullHeatOf(node, null)
    const bars = vol ? yearBars40(node, vol) : null
    const views = {}
    for (const v of ['1', '2', '3']) {
      if (!String(node.scope || '').includes(v)) continue
      views[VOL_NAME[v]] = kpView(node, v)
    }
    return { id: node.id, name: node.name, scope: node.scope, heat, bars, views }
  })
  if (args.json) {
    console.log(JSON.stringify({ query, paper: paper || null, results }, null, 2))
    return
  }
  for (const r of results) {
    console.log(`# ${r.name}（kpId:${r.id} · 适用 ${String(r.scope).split('').map((v) => VOL_NAME[v]).join('/')}）`)
    console.log('')
    console.log(`## 出场热度${paper ? `（${paper}）` : '（三卷合计）'}`)
    console.log(`- 近六年 2021–2026（n6）：**${r.heat.n6} 次** ｜ 2009–2020：${r.heat.old} 次 ｜ 1987–2008（题面判定）：${r.heat.arc} 次 ｜ 40 年合计：${r.heat.all} 次`)
    if (r.heat.first09 || r.heat.first40) console.log(`- 最早/最晚出场：${r.heat.first40 || r.heat.first09} / ${r.heat.last40 || r.heat.last09}`)
    console.log('')
    if (r.bars) {
      const nonzero = r.bars.filter((b) => b.n > 0)
      console.log('## 逐年出场（1987–2026，* 为 1987–2008 题面判定段）')
      console.log(nonzero.map((b) => `${b.y}${b.era === 'arc' ? '*' : ''}:${b.n}`).join('  ') || '（无）')
      console.log('')
    }
    for (const [p, view] of Object.entries(r.views)) {
      console.log(`## ${p} 标准思路族（${view.fams.length} 条）`)
      if (!view.fams.length) console.log('（该卷暂无标准思路整理）')
      for (const f of view.fams) console.log(`${f.n}. ${f.t}`)
      console.log('')
      console.log(`## ${p} 出场真题（${view.qs.length} 题，近→远）`)
      console.log(view.qs.map((q) => `${q.y}·第${q.no}题(${q.type}${q.score ? ' ' + q.score + '分' : ''})`).join('；') || '（暂无）')
      console.log('')
    }
  }
}

function cmdPrior(args) {
  const rows = loadData('prior.json')
  const search = args.search ? String(args.search).trim() : ''
  const chapter = args.chapter ? String(args.chapter).trim() : ''
  const n = args.n === undefined ? 30 : Number(args.n)
  if (!Number.isInteger(n) || n < 1 || n > 300) fail('--n 需为 1–300 的整数')
  let filtered = rows
  if (search) filtered = filtered.filter((r) => r.some((cell) => String(cell).includes(search)))
  if (chapter) filtered = filtered.filter((r) => String(r[0]).includes(chapter))
  const out = filtered.slice(0, n).map((r) => ({ chapter: r[0], section: r[1], point: r[2], freq: r[3], difficulty: r[4], score: r[5] }))
  if (args.json) {
    console.log(JSON.stringify({ search: search || null, chapter: chapter || null, total: filtered.length, rows: out }, null, 2))
    return
  }
  console.log(`# 考频先验明细（共 ${filtered.length} 行${search ? `，搜索「${search}」` : ''}${chapter ? `，章节含「${chapter}」` : ''}，显示前 ${out.length} 行）`)
  console.log('')
  console.log('| 章节 | 题型 | 考点 | 考频 | 难度 | 分值 |')
  console.log('|---|---|---|---|---|---|')
  for (const r of out) console.log(`| ${r.chapter} | ${r.section} | ${r.point} | ${r.freq} | ${r.difficulty} | ${r.score} |`)
}

function syllabusChapterFor(code, exam) {
  const syl = loadData('syllabus.json')
  const examName = typeof exam === 'string' && exam.startsWith('数') ? exam : VOL_EXAM[exam] || exam
  const ch = (syl.chapters || []).find((c) => c.code === code)
  if (!ch) return null
  const title = (ch.titles || {})[examName] || (ch.titles || {})['数一'] || ch.code
  return { ...ch, title }
}

function cmdOutline(args) {
  const paper = normalizePaper(args.paper)
  const syl = loadData('syllabus.json')
  const exam = paper ? (paper === '数学一' ? '数一' : paper === '数学二' ? '数二' : '数三') : null
  const chapters = syl.chapters || []
  if (args.chapter) {
    const ch = syllabusChapterFor(String(args.chapter).toUpperCase(), exam || '数一')
    if (!ch) fail(`找不到章编码 ${args.chapter}（可用编码：${chapters.map((c) => c.code).join(', ')}）`)
    const points = (ch.pointsCommon || []).concat(exam ? ((ch.pointsByExam || {})[exam] || []) : [])
    if (args.json) { console.log(JSON.stringify({ exam: exam || '全卷', ...ch, points }, null, 2)); return }
    console.log(`# ${ch.code} ${ch.title}（适用：${(ch.exams || []).join('、')}）`)
    console.log('')
    console.log('## 考试内容')
    for (const p of points) console.log(`- ${p}`)
    if (ch.notes) { console.log(''); console.log(`备注：${ch.notes}`) }
    return
  }
  const kw = args.search ? String(args.search).trim() : ''
  const list = chapters.filter((c) => {
    if (exam && !(c.exams || []).includes(exam)) return false
    if (!kw) return true
    const title = (c.titles || {})[exam] || ''
    const allPoints = (c.pointsCommon || []).concat(...Object.values(c.pointsByExam || {})).join('；')
    return title.includes(kw) || allPoints.includes(kw) || c.code.toLowerCase() === kw.toLowerCase()
  })
  if (args.json) {
    console.log(JSON.stringify({ exam: exam || '全卷', search: kw || null, chapters: list.map((c) => ({ code: c.code, title: (c.titles || {})[exam || '数一'] || c.code, exams: c.exams, points: kw ? (c.pointsCommon || []).concat(exam ? ((c.pointsByExam || {})[exam] || []) : []) : undefined })) }, null, 2))
    return
  }
  console.log(`# 官方大纲章节${exam ? `（${exam}）` : '（三卷）'}${kw ? ` · 搜索「${kw}」` : ''}`)
  console.log('')
  for (const c of list) {
    const title = (c.titles || {})[exam || '数一'] || c.code
    console.log(`## ${c.code} ${title}（适用：${(c.exams || []).join('、')}）`)
    if (kw) {
      const all = (c.pointsCommon || []).concat(exam ? ((c.pointsByExam || {})[exam] || []) : [])
      for (const p of all.filter((x) => x.includes(kw))) console.log(`- ${p}`)
    } else {
      console.log('（用 --chapter 或 --search 查看具体考试内容条目）')
    }
  }
  console.log('')
  console.log(`说明：${syl.meta.basis}；${syl.meta.reading}。`)
}

function cmdTree(args) {
  const paper = normalizePaper(args.paper)
  if (!paper) fail('缺少 --paper（数学一 / 数学二 / 数学三）')
  const vol = EXAM_VOL[paper]
  const kpIndex = kpById()
  const syl = loadData('syllabus.json')
  const atoms = buildAtoms()
  const chapterFilter = args.chapter ? String(args.chapter).toUpperCase() : null
  const kpKw = args.kp ? String(args.kp).trim() : ''
  let chapters = (syl.chapters || []).filter((c) => (c.exams || []).includes(paper === '数学一' ? '数一' : paper === '数学二' ? '数二' : '数三'))
  if (chapterFilter) chapters = chapters.filter((c) => c.code === chapterFilter)
  if (!chapters.length) fail(`没有匹配的章节（可用编码：${(syl.chapters || []).map((c) => c.code).join(', ')}）`)

  const build = (ch) => {
    const chAtoms = atoms.filter((a) => a.code === ch.code && (a.kind === 'common' || (a.kind === 'exam' && a.exam.includes(paper[1] === '一' ? '数一' : paper[1] === '二' ? '数二' : '数三'))))
    return {
      code: ch.code,
      title: (ch.titles || {})[paper === '数学一' ? '数一' : paper === '数学二' ? '数二' : '数三'] || ch.code,
      atoms: chAtoms.map((a) => {
        const kps = mapKpIds(a.id, vol, kpIndex)
          .map((id) => kpView(kpIndex.get(id), vol))
          .filter(Boolean)
          .map((v) => ({ id: v.id, ...v }))
        return { id: a.id, text: a.text, kind: a.kind, kps }
      }),
    }
  }
  let tree = chapters.map(build)
  if (kpKw) {
    tree = tree.map((c) => ({ ...c, atoms: c.atoms.filter((a) => a.text.includes(kpKw) || a.kps.some((k) => k.name.includes(kpKw) || k.id === kpKw)) }))
      .filter((c) => c.atoms.length)
  }
  if (args.json) { console.log(JSON.stringify({ paper, chapters: tree }, null, 2)); return }
  console.log(`# 大纲考点树（${paper} · ${tree.length} 章）`)
  console.log('')
  for (const c of tree) {
    console.log(`## ${c.code} ${c.title}`)
    for (const a of c.atoms) {
      const tags = a.kps.length ? a.kps.map((k) => `${k.name}（${k.fams.length} 思路 / ${k.qs.length} 题）`).join('，') : '真题库暂无对应题目'
      console.log(`- ${a.text}`)
      console.log(`  ↳ ${tags}`)
      for (const k of a.kps) {
        for (const f of k.fams) console.log(`    · 思路 ${f.n}：${f.t}`)
      }
    }
    console.log('')
  }
}

function cmdDecade(args) {
  const d = loadData('decade.json')
  if (args.json) { console.log(JSON.stringify(d, null, 2)); return }
  console.log(`# 40 年真题档案（${d.meta.from}–${d.meta.to}，共 ${d.all.questions} 题）`)
  console.log('')
  console.log(`- 标注段：${d.meta.labeledFrom} 起（逐题考点标注）；${d.archive.spanYears} 年归档段为 1987–2008 题面判定。`)
  console.log(`- 每年题量：${d.years.map((r) => `${r.y}(${Object.values(r.p).reduce((s, n) => s + n, 0)})`).join(' ')}`)
  console.log('')
  console.log(d.meta.note || '')
}

const COMMANDS = { top: cmdTop, info: cmdInfo, prior: cmdPrior, outline: cmdOutline, tree: cmdTree, decade: cmdDecade }

function main() {
  const [cmd, ...rest] = process.argv.slice(2)
  if (!cmd || cmd === '--help' || cmd === '-h' || cmd === 'help') { console.log(HELP); return }
  if (!COMMANDS[cmd]) fail(`未知子命令：${cmd}。运行 node scripts/kp.mjs --help`)
  const args = parseArgs(rest, {
    value: ['--paper', '--n', '--search', '--chapter', '--kp'],
    flags: ['--json', '--years'],
  })
  if (args.help) { console.log(HELP); return }
  COMMANDS[cmd](args)
}

main()

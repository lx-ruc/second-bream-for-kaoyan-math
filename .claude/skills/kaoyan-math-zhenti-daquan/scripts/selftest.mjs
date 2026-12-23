#!/usr/bin/env node
/**
 * 考研数学第二大脑 · 全 CLI 自检（不写用户状态：使用临时 state 文件）
 * 用法：node scripts/selftest.mjs
 */
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'kaoyan-selftest-'))
const state = path.join(tmp, 'state.json')
const env = { ...process.env, KAOYAN_STATE: state }
let passed = 0
let failed = 0

function run(script, args, expect) {
  try {
    const out = execFileSync(process.execPath, [path.join(HERE, script), ...args], { encoding: 'utf8', env, timeout: 60000 })
    if (expect && !out.includes(expect)) throw new Error(`输出缺少「${expect}」`)
    passed++
    return out
  } catch (error) {
    failed++
    console.error(`✗ ${script} ${args.join(' ')}\n  ${error.message}`)
    return ''
  }
}

function runFail(script, args) {
  try {
    execFileSync(process.execPath, [path.join(HERE, script), ...args], { encoding: 'utf8', env, timeout: 60000, stdio: 'pipe' })
    failed++
    console.error(`✗ 预期失败但成功：${script} ${args.join(' ')}`)
  } catch {
    passed++
  }
}

// 1) 学习系统
run('study.mjs', ['init', '--paper', '数学二', '--target', '120', '--exam-date', '2027-12-25'], '已保存学习档案')
run('study.mjs', ['diagnostic', '--paper', '数学二', '--n', '8', '--seed', '2'], '摸底小测')
const nextOut = run('study.mjs', ['next', '--paper', '数学二', '--n', '5', '--json'])
let firstQid = null
try { firstQid = JSON.parse(nextOut).questions[0].id } catch { failed++; console.error('✗ next --json 解析失败') }
if (firstQid) {
  run('study.mjs', ['grade', '--qid', String(firstQid), '--answer', 'A', '--record', '--minutes', '3'], '判分结果')
  run('study.mjs', ['record', '--qid', String(firstQid), '--mastery', '0.6', '--mode', 'intake'], '掌握度 0.6')
}
run('study.mjs', ['due', '--paper', '数学二'], '到期')
run('study.mjs', ['mastery', '--paper', '数学二'], '掌握度热力图')
run('study.mjs', ['diagnose', '--paper', '数学二'], '诊断')
run('study.mjs', ['plan', '--paper', '数学二', '--target', '120', '--exam-date', '2027-12-25'], '目标')
run('study.mjs', ['report', '--days', '7'], '学习周报')
run('study.mjs', ['graph', '--paper', '数学二', '--format', 'text'], '考点')
run('study.mjs', ['focus', '--minutes', '25', '--note', '自检'], '已记录专注')
runFail('study.mjs', ['record', '--qid', '1', '--mastery', '0.5'])

// 2) 模考系统
const examOut = run('exam.mjs', ['exam', '--paper', '数学二', '--seed', '7', '--json', '--out', path.join(tmp, 'exam.html')])
let exam = null
try { exam = JSON.parse(examOut) } catch { failed++; console.error('✗ exam --json 解析失败') }
if (exam) {
  if (exam.count !== 22 || exam.totalScore !== 150) { failed++; console.error(`✗ 全真卷应为 22 题 150 分，实际 ${exam.count} 题 ${exam.totalScore} 分`) } else passed++
  run('exam.mjs', ['grade-exam', '--exam', exam.id, '--answers', '1:A,2:B', '--json'], 'totalEarned')
}
run('exam.mjs', ['exam', '--paper', '数学二', '--year', '2024', '--json', '--no-save'], '2024 年真题整卷')
run('exam.mjs', ['exam', '--paper', '数学二', '--weak', '--n', '8', '--json', '--no-save'], '薄弱考点强化卷')
run('exam.mjs', ['exam', '--paper', '数学二', '--wrong', '--json', '--no-save'], '错题重考卷')
run('exam.mjs', ['exam', '--paper', '数学二', '--kp', '变限积分', '--n', '4', '--json', '--no-save'], '考点专项卷')

// 3) 公式随身看
run('formula.mjs', ['list', '--paper', '数学二', '--search', '等价无穷小'], '公式清单')
run('formula.mjs', ['show', '--id', 'f_d399832150'], 'latex')
run('formula.mjs', ['next', '--paper', '数学二', '--n', '3'], '公式背记队列')
run('formula.mjs', ['rate', '--id', 'f_d399832150', '--choice', 'known'], '下次复习')
run('formula.mjs', ['stats', '--paper', '数学二'], '总卡数')
runFail('formula.mjs', ['rate', '--id', 'f_d399832150', '--choice', 'bad'])

// 4) 考点热度 / 考频 / 大纲
run('kp.mjs', ['top', '--paper', '数学二', '--n', '5'], '考频先验排行')
run('kp.mjs', ['info', '变限积分', '--paper', '数学二'], '出场热度')
run('kp.mjs', ['prior', '--search', '变限'], '考频先验明细')
run('kp.mjs', ['outline', '--paper', '数学一', '--chapter', 'H1'], '考试内容')
run('kp.mjs', ['tree', '--paper', '数学二', '--chapter', 'H1'], '大纲考点树')
run('kp.mjs', ['decade'], '40 年真题')

// 5) 知识卡 / 今日复习
const cardOut = run('cards.mjs', ['add', '--type', 'wrong', '--title', '自检错题', '--tags', 'H2.3', '--error-type', '思路缺失', '--body', '题干要点：测试\n迁移规则：二次罗尔', '--json'])
let cardId = null
try { cardId = JSON.parse(cardOut).card.id } catch { failed++; console.error('✗ cards add --json 解析失败') }
run('cards.mjs', ['list', '--tag', 'H2.3'], '知识卡列表')
run('cards.mjs', ['due'], '今日复习')
if (cardId) {
  run('cards.mjs', ['done', '--id', cardId, '--result', 'ok'], '下次复习')
  run('cards.mjs', ['show', '--id', cardId], '迁移规则')
  run('cards.mjs', ['export', '--id', cardId], '---')
  run('cards.mjs', ['remove', '--id', cardId], '已删除')
}
run('cards.mjs', ['stats'], '知识卡统计')

// 6) 真题档案室 / 搜题 / 判定
run('qbank.mjs', ['stats', '--paper', '数学二'], '真题档案室统计')
run('qbank.mjs', ['browse', '--paper', '数学二', '--year', '2024', '--type', '选择题', '--limit', '3'], '真题档案室')
run('qbank.mjs', ['show', '--id', '2256'], '答案')
const qfile = path.join(tmp, 'q.txt')
fs.writeFileSync(qfile, '已知当 x → 0 时，a x^2 + b x + arcsin x 与 三次根号(1 + x^2) - 1 是等价无穷小，则 a, b 的值为\nA. a = 1/3, b = -1\nB. a = 1/3, b = 1\nC. a = 2/3, b = -1\nD. a = 2/3, b = 1\n')
run('qbank.mjs', ['match', '--query-file', qfile, '--paper', '数学二'], '考点候选')
run('qbank.mjs', ['original', '--query-file', qfile, '--paper', '数学二'], '真题级')
run('qbank.mjs', ['judge', '--kp', '变限积分', '--paper', '数学二', '--fam', '1'], '贴合')
run('qbank.mjs', ['judge', '--kp', '假设检验', '--paper', '数学二'], '超纲')
run('qbank.mjs', ['intake', '--query-file', qfile, '--paper', '数学二'], '记一道题')
run('qbank.mjs', ['assess', '--paper', '数学二', '--tags', 'H2.3,H3.2', '--fidelity', '1,1,1,1,1,1', '--level', '掌握', '--format', '解答', '--minutes', '15', '--transfer', 'high'], '值得做')
run('qbank.mjs', ['assess', '--paper', '数学二', '--tags', 'P8', '--fidelity', '1,1,1,1,1,1', '--level', '掌握', '--format', '解答', '--minutes', '15'], '不值得做')
run('qbank.mjs', ['fav', '--id', '2256'], '已收藏')
run('qbank.mjs', ['favs', '--paper', '数学二'], '收藏')
run('qbank.mjs', ['wrong', '--id', '2256'], '已加入错题本')
run('qbank.mjs', ['wrongs', '--paper', '数学二'], '错题本')

// 7) 原有检索
run('find_similar.mjs', ['--stats'], 'total')
run('find_similar.mjs', ['--kp', '变限积分', '--paper', '数学二', '--top', '3'], '真题检索结果')

fs.rmSync(tmp, { recursive: true, force: true })
console.log(`\n自检完成：${passed} 通过，${failed} 失败`)
if (failed) process.exit(1)

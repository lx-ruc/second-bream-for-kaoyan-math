#!/usr/bin/env node
/**
 * 从仓库真题数据重建 skill 自带的 data/qbank.json。
 * 源数据：
 *   data/external/qbank-by-chapter.json       章节/考点 → 年份 → 题目（纯文本，1987–2027）
 *   data/external/qbank-tex/数学{一,二,三}.json 同 id 的 LaTeX 题面/答案/解析
 *   data/external/anno-1987.json              考点提示 hint
 * 默认源根目录为 skill 所在仓库根（../../../data/external），可用 QBANK_SOURCE_DIR 覆盖。
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const SKILL = path.resolve(HERE, '..')
const SRC = process.env.QBANK_SOURCE_DIR || path.resolve(SKILL, '..', '..', '..', 'data', 'external')
const OUT_DIR = path.join(SKILL, 'data')
const PAPERS = ['数学一', '数学二', '数学三']

function readJson(p) {
  return JSON.parse(fs.readFileSync(p, 'utf8'))
}

const chapterBank = readJson(path.join(SRC, 'qbank-by-chapter.json'))
const texBank = {}
for (const p of PAPERS) texBank[p] = readJson(path.join(SRC, 'qbank-tex', `${p}.json`)).byId

let hintById = {}
try {
  const anno = readJson(path.join(SRC, 'anno-1987.json'))
  hintById = Object.fromEntries((anno.kps || []).map((k) => [k.id, k.hint || '']))
} catch { /* hint 可选 */ }

const questions = []
const kps = []
const seenKp = new Set()
const texMissing = []

for (const paper of PAPERS) {
  const p = chapterBank.papers[paper]
  for (const ch of p.chapters) {
    for (const kp of ch.kps) {
      const kpKey = `${paper}|${kp.kpId}`
      if (!seenKp.has(kpKey)) {
        seenKp.add(kpKey)
        kps.push({
          id: kp.kpId,
          name: kp.kp,
          paper,
          subject: ch.subject,
          chapter: ch.chapter,
          count: kp.questionCount,
          hint: hintById[kp.kpId] || '',
        })
      }
      for (const y of kp.years) {
        for (const q of y.questions) {
          const t = texBank[paper][q.id]
          if (!t) texMissing.push(`${paper}:${q.id}`)
          questions.push({
            id: q.id,
            legacyId: q.legacyId,
            paper,
            year: q.year,
            no: q.no,
            type: q.type,
            score: q.score,
            subject: ch.subject,
            chapter: ch.chapter,
            kpId: kp.kpId,
            kp: kp.kp,
            stem: q.stem,
            options: q.options || {},
            answer: q.answer ?? '',
            solution: q.solution ?? '',
            stemTex: t?.stem || '',
            optionsTex: t?.options || {},
            answerTex: t?.answer ?? '',
            solutionTex: t?.solution ?? '',
            pending: q.pending === true,
            srcPaper: q.srcPaper || '',
          })
        }
      }
    }
  }
}

const out = {
  meta: {
    title: '考研数学真题题库 1987–2026（另含 2027 扫描待补）',
    from: 1987,
    to: 2026,
    built: new Date().toISOString().slice(0, 10),
    count: questions.length,
    papers: PAPERS,
    sources: ['qbank-by-chapter.json', 'qbank-tex/*.json', 'anno-1987.json'],
  },
  kps,
  questions,
}

fs.mkdirSync(OUT_DIR, { recursive: true })
const outPath = path.join(OUT_DIR, 'qbank.json')
fs.writeFileSync(outPath, JSON.stringify(out))
console.log(`已生成 ${outPath}`)
console.log(`题目 ${questions.length} 道 (待补 ${questions.filter((q) => q.pending).length})，考点 ${kps.length} 个，缺 LaTeX ${texMissing.length} 条`)
if (texMissing.length) console.log(texMissing.slice(0, 10).join(', '))

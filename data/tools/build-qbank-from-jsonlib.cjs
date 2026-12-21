#!/usr/bin/env node
/**
 * 以「考研数学真题 JSON 库」为主数据源，重建按「章节 → 考点 → 年份 → 题目」组织的题库 JSON。
 *
 * 数据来源（data/external/zhenti-jsonlib/，原始 LaTeX JSON 库原样入库）：
 *   题目+答案.json                1987–2026 共 2282 题（id 1–2282，含答案与结构化解析）
 *   2027_考研数学真题_扫描.json    2027 共 52 题 / 66 座位（id 2283–2334，仅题干+选项）
 * 章节与考点（旧库分类）：
 *   data/external/qbank-archive-by-chapter/  旧题库（按旧题 id 分类，已冻结不再更新）
 *   旧题逐条与新库匹配（Dice 2-gram）后继承 chapterId / kpId / syllabusAtoms / score / legacyId。
 *   新库独有的 1987–1996 数学Ⅱ·数学Ⅴ 与 2027 题，考点由人工判定，存于
 *   data/external/zhenti-jsonlib-classify.json（id → kpId）。
 *
 * 卷种归并（新库 1987–1996 有 Ⅰ–Ⅴ 五卷，小程序只有数一/二/三三个分包）：
 *   数学一包：1987–1996 取 数学Ⅰ + 数学Ⅱ，1997–2008 取 数学1，2009–2027 取 数学一
 *   数学二包：1987–1996 取 数学Ⅲ，        1997–2008 取 数学2，2009–2027 取 数学二
 *   数学三包：1987–1996 取 数学Ⅳ + 数学Ⅴ，1997–2008 取 数学3，2009–2027 取 数学三
 *   优先用卷种序列里靠前那卷的题号（1987–1996 数一用 Ⅰ 的题号、数三用 Ⅳ 的题号，与旧库一致）。
 *   同一题在一年内可能有两个题号（如只出现在 Ⅱ 的题用 Ⅱ 的题号）。
 *
 * 文本：LaTeX → 可读 Unicode 纯文本（data/tools/lib/tex-to-plain.cjs），可直接进 WXML <text>。
 * 图片：新库引用的 144 张图片文件缺失，题干配图/选项图/解析图统一落成文字占位
 *       （旧库同题有「[图：描述]」的沿用描述，否则「[图]」）。
 * 2027：仅题干与选项，answer/solution 写占位文案并带 pending:true，等官方答案公布后再补。
 *
 * 输出：
 *   data/external/qbank-by-chapter/{数学一,数学二,数学三}.json   分卷（小程序构建输入）
 *   data/external/qbank-by-chapter.json                         三卷合并
 *   data/external/qbank-idmap.json                              旧 id ↔ 新 id（按卷，供本机记录迁移）
 *   data/external/exam-qbank.json                               2009–2026 真题详情（键 卷|年|题号，packageExam 用）
 *
 * 用法：node data/tools/build-qbank-from-jsonlib.cjs [--out <目录>] [--no-split]
 */
'use strict';

const fs = require('fs');
const path = require('path');
const { texToPlain } = require('./lib/tex-to-plain.cjs');

const ROOT = path.resolve(__dirname, '..', '..');
const DATA = path.join(ROOT, 'data', 'external');
const SRC = path.join(DATA, 'zhenti-jsonlib');
const ARCHIVE_SRC = path.join(DATA, 'qbank-archive-by-chapter');
const EXAM_KP_FILE = path.join(DATA, 'exam-kp.json');
const MP = path.join(ROOT, '考研数学第二大脑', 'mp');
const BUILT = '2026-12-21';

const PAPERS = [
  { pk: '1', name: '数学一', exam: '数一' },
  { pk: '2', name: '数学二', exam: '数二' },
  { pk: '3', name: '数学三', exam: '数三' },
];
const VOL_EXAM = { '1': '数一', '2': '数二', '3': '数三' };

// 每个题库分包从新库哪些卷种取题（按数组顺序优先取题号）
const PACKAGE_KEYS = {
  '1': { early: ['数学Ⅰ', '数学Ⅱ'], mid: ['数学1'], late: ['数学一'] },
  '2': { early: ['数学Ⅲ'], mid: ['数学2'], late: ['数学二'] },
  '3': { early: ['数学Ⅳ', '数学Ⅴ'], mid: ['数学3'], late: ['数学三'] },
};

const PENDING_ANSWER = '暂无答案（2027 年真题官方答案尚未公布）';
const PENDING_SOLUTION = '暂无解析（2027 年真题解析尚未收录）。';
const PENDING_YEAR = 2027;

function arg(flag, dflt) {
  const i = process.argv.indexOf(flag);
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : dflt;
}
const OUT_DIR = path.resolve(arg('--out', DATA));
const NO_SPLIT = process.argv.includes('--no-split');
const CLASSIFY_FILE = path.resolve(arg('--classify', path.join(DATA, 'zhenti-jsonlib-classify.json')));

function fail(msg) {
  console.error('✗ ' + msg);
  process.exit(1);
}

function readJson(p) {
  return JSON.parse(fs.readFileSync(p, 'utf8'));
}

/* ---------------- 章节 / 考点目录（与旧库归档脚本 build-qbank-archive.cjs 同源） ---------------- */

const SYL = require(path.join(MP, 'data', 'syllabus.js'));
const KP = require(path.join(MP, 'data', 'kp.js'));
const KP_NODES = KP.nodes || [];
const KP_INDEX = new Map(KP_NODES.map((n, i) => [n.id, { node: n, order: i }]));
const SUBJECT_ORDER = ['calc', 'linear', 'prob'];
const SUBJECT_NAME = { calc: '高等数学', linear: '线性代数', prob: '概率论与数理统计' };

function stripOrdinal(t) {
  return String(t || '').replace(/^[一二三四五六七八九十]+、/, '').trim();
}

const TITLE_IDX = {};
for (const c of SYL.chapters || []) {
  for (const [exam, title] of Object.entries(c.titles || {})) {
    TITLE_IDX[exam] = TITLE_IDX[exam] || {};
    TITLE_IDX[exam][stripOrdinal(title)] = c.code;
  }
}

function chapterCodeOf(node, pk) {
  const exam = VOL_EXAM[pk];
  const raw = node.chap && node.chap[pk];
  if (!raw) return null;
  const name = stripOrdinal(raw);
  if (name === '参数估计与假设检验') {
    if (/假设检验/.test(node.name)) return exam === '数一' ? 'P8' : 'P8H';
    return 'P7';
  }
  if (name === '向量代数与空间解析几何' && exam === '数一') return 'H4';
  if (name === '矩阵的特征值与特征向量' && exam === '数一') return 'L5';
  if (name === '多维随机变量及其分布' && exam === '数三') return 'P3';
  return (TITLE_IDX[exam] || {})[name] || null;
}

function chaptersOfPaper(pk) {
  const exam = VOL_EXAM[pk];
  const out = [];
  for (const key of SUBJECT_ORDER) {
    for (const c of SYL.chapters || []) {
      if (c.subjectKey !== key || (c.exams || []).indexOf(exam) < 0) continue;
      out.push({ code: c.code, subject: SUBJECT_NAME[key], chapter: (c.titles || {})[exam] || c.code });
    }
  }
  // 数三 1995 年真题考过假设检验（现行数三大纲已不考），单独归为一个历史章节。
  if (pk === '3') {
    out.push({ code: 'P8H', subject: SUBJECT_NAME.prob, chapter: '八、假设检验（历史真题）' });
  }
  return out;
}

/** kpId → {pk: chapterCode}；以及 pk → 该卷可用 kpId 集合 */
function buildKpChapterIndex() {
  const byKp = new Map();
  const byPk = { '1': new Set(), '2': new Set(), '3': new Set() };
  for (const n of KP_NODES) {
    for (const pk of ['1', '2', '3']) {
      const code = chapterCodeOf(n, pk);
      if (!code) continue;
      if (!byKp.has(n.id)) byKp.set(n.id, {});
      byKp.get(n.id)[pk] = code;
      byPk[pk].add(n.id);
    }
  }
  return { byKp, byPk };
}
const KP_CHAPTER = buildKpChapterIndex();

/* ---------------- 文本转换 ---------------- */

function replaceFigures(s) {
  return String(s || '')
    .replace(/\r\n/g, '\n')
    .replace(/!\[([^\]]*)\]\(([^)]+)\)/g, (m, alt) => {
      const a = String(alt || '').trim();
      return a ? '[图：' + a + ']' : '[图]';
    });
}

// 占位宏在数学模式里会被 texToPlain 当成下标符号（____ → _(_())），先用私用区字符占位，转完再换回
const ANSWER_BLANK_MARK = '\uE000';
const CHOICE_BLANK_MARK = '\uE001';

/** 题干/选项/答案/解析的 LaTeX → 可读纯文本。 */
function conv(s) {
  const src = replaceFigures(s)
    .replace(/\\answerblank/g, ANSWER_BLANK_MARK)
    .replace(/\\choiceblank/g, CHOICE_BLANK_MARK);
  return texToPlain(src)
    .replace(/\uE000/g, '____')
    .replace(/\uE001/g, '（ ）');
}

/** 匹配用的扁平文本（不含图片占位）。 */
function plainForMatch(q) {
  let s = conv(q.stem);
  if (q.sub_questions) for (const sq of q.sub_questions) s += ' ' + conv(sq.stem);
  s += ' ' + Object.values(q.options || {}).map((x) => conv(x)).join(' ');
  return s;
}

function norm(s) {
  return String(s || '').toLowerCase()
    .replace(/[\s　,，。；;：:、（）()\[\]{}]/g, '')
    .replace(/[−–—]/g, '-')
    .replace(/\$/g, '');
}

function grams(s) {
  const a = [];
  for (let k = 0; k < s.length - 1; k++) a.push(s.slice(k, k + 2));
  return a;
}

function dice(a, b) {
  a = norm(a);
  b = norm(b);
  if (a === b) return 1;
  if (!a.length || !b.length) return 0;
  const A = grams(a);
  const B = grams(b);
  const m = new Map();
  for (const g of A) m.set(g, (m.get(g) || 0) + 1);
  let inter = 0;
  for (const g of B) {
    const c = m.get(g) || 0;
    if (c > 0) { inter++; m.set(g, c - 1); }
  }
  return (2 * inter) / (A.length + B.length);
}

/* ---------------- 读取数据 ---------------- */

function loadNewLibrary() {
  const main = readJson(path.join(SRC, '题目+答案.json'));
  const scan = readJson(path.join(SRC, '2027_考研数学真题_扫描.json'));
  const all = main.concat(scan);
  const seen = new Set();
  for (const q of all) {
    if (!Number.isInteger(q.id) || !q.id) fail('新库题目 id 非法: ' + JSON.stringify(q.id));
    if (seen.has(q.id)) fail('新库题目 id 重复: ' + q.id);
    seen.add(q.id);
    if (!q.year || !q.type || !q.stem || !Array.isArray(q.papers) || !q.index_by_paper) {
      fail('新库题目 ' + q.id + ' 字段不完整');
    }
    if (q.year === PENDING_YEAR) {
      if (q.answer || q.analysis) fail('2027 题目 ' + q.id + ' 不应带答案/解析');
    } else if (!q.answer || !Array.isArray(q.analysis) || !q.analysis.length) {
      fail('新库题目 ' + q.id + ' 缺答案或解析');
    }
    const keys = Object.keys(q.index_by_paper);
    if (keys.length !== q.papers.length) fail('新库题目 ' + q.id + ' papers 与 index_by_paper 数量不一致');
  }
  return all;
}

function loadArchiveSeats() {
  const out = [];
  for (const p of PAPERS) {
    const file = path.join(ARCHIVE_SRC, p.name + '.json');
    if (!fs.existsSync(file)) fail('缺少旧库归档文件: ' + file);
    const bank = readJson(file);
    for (const ch of bank.chapters) {
      for (const kp of ch.kps) {
        for (const yr of kp.years) {
          for (const q of yr.questions) {
            out.push({
              pk: p.pk,
              paper: p.name,
              chapterId: ch.chapterId,
              kpId: kp.kpId,
              subject: ch.subject,
              old: q,
            });
          }
        }
      }
    }
  }
  return out;
}

/* ---------------- 旧库座位 → 新库题目 匹配 ---------------- */

function poolForNew(pk, year, all) {
  if (year <= 1996) return all.filter((q) => q.year === year);
  const key = year <= 2008 ? '数学' + pk : '数学' + ({ '1': '一', '2': '二', '3': '三' })[pk];
  return all.filter((q) => q.year === year && (q.papers || []).includes(key));
}

function matchOldSeats(archiveSeats, all) {
  const plainCache = new Map();
  const plainOf = (q) => {
    if (!plainCache.has(q.id)) plainCache.set(q.id, plainForMatch(q));
    return plainCache.get(q.id);
  };
  const pools = new Map();
  const poolOf = (pk, year) => {
    const k = pk + '|' + year;
    if (!pools.has(k)) pools.set(k, poolForNew(pk, year, all).map((q) => ({ q, t: plainOf(q) })));
    return pools.get(k);
  };
  const byPkNew = new Map(); // 'newId|pk' → seat
  const matchedNew = new Set();
  const weak = [];
  for (const seat of archiveSeats) {
    const o = seat.old;
    const oldTxt = o.stem + ' ' + Object.values(o.options || {}).join(' ');
    let best = null; let bs = -1; let second = -1;
    for (const item of poolOf(seat.pk, o.year)) {
      const s = dice(oldTxt, item.t);
      if (s > bs) { second = bs; bs = s; best = item.q; }
      else if (s > second) second = s;
    }
    if (!best || bs < 0.4 || bs - second < 0.08) {
      fail('旧题无法唯一匹配新库: 卷' + seat.pk + ' ' + o.year + ' 第' + o.no + ' 题 oldId=' + o.id + ' best=' + bs.toFixed(3) + ' second=' + second.toFixed(3));
    }
    const k = best.id + '|' + seat.pk;
    if (byPkNew.has(k)) fail('新库题目 ' + best.id + ' 在卷' + seat.pk + ' 匹配到多道旧题');
    byPkNew.set(k, { seat, newId: best.id, score: bs });
    matchedNew.add(best.id);
    if (bs < 0.6) weak.push({ oldId: o.id, newId: best.id, year: o.year, no: o.no, pk: seat.pk, score: +bs.toFixed(3) });
  }
  return { byPkNew, matchedNew, weak };
}

/* ---------------- 题目记录组装 ---------------- */

function figureFromOld(oldStem) {
  const m = String(oldStem || '').match(/\[图(?:：([^\]]*))?\]/);
  if (!m) return '[图]';
  return m[1] ? '[图：' + m[1] + ']' : '[图]';
}

function stemText(q, oldStem) {
  let s = conv(q.stem);
  if (q.sub_questions && q.sub_questions.length) {
    for (const sq of q.sub_questions) {
      s += '\n\n' + conv(sq.label) + ' ' + conv(sq.stem);
    }
  }
  const hasFig = !!q.picture || /\[图/.test(String(oldStem || ''));
  if (hasFig) s += '\n\n' + figureFromOld(oldStem);
  return s;
}

function optionsOf(q) {
  if (q.type !== '选择题') return {};
  const out = {};
  for (const k of ['A', 'B', 'C', 'D']) {
    if (q.options && q.options[k]) out[k] = conv(q.options[k]);
  }
  if (Object.keys(out).length !== 4) fail('选择题 ' + q.id + ' 选项不是 4 个');
  return out;
}

function answerText(q) {
  if (q.year === PENDING_YEAR) return PENDING_ANSWER;
  if (Array.isArray(q.answer)) {
    const items = q.answer.map((x) => (x == null ? '' : conv(x)));
    if (items.length === 1) return items[0];
    if (q.type === '填空题') return items.join('；');
    return items.map((x, i) => '(' + (i + 1) + ') ' + x).join('；');
  }
  return conv(q.answer);
}

const METHOD_ORD = ['一', '二', '三', '四', '五', '六', '七', '八', '九'];

function solutionText(q) {
  if (q.year === PENDING_YEAR) return PENDING_SOLUTION;
  if (!Array.isArray(q.analysis) || !q.analysis.length) fail('题目 ' + q.id + ' 缺解析');
  const multiPart = q.analysis.length > 1;
  const parts = q.analysis.map((a, ai) => {
    const methods = a.methods || [];
    const segs = methods.map((m, mi) => {
      const blocks = (m.blocks || [])
        .map((b) => (b.type === 'image' ? '[图]' : conv(b.text || '')))
        .filter((x) => String(x).trim());
      let body = blocks.join('\n\n');
      if (m.title) body = conv(m.title) + '\n' + body;
      if (methods.length > 1) body = '（法' + (METHOD_ORD[mi] || mi + 1) + '）' + body;
      return body;
    });
    let seg = segs.join('\n\n');
    if (multiPart) {
      const num = String(a.index || ai + 1);
      // 少数解析正文自带「(1)」编号，不重复加前缀
      const already = new RegExp('^\\s*[（(]\\s*' + num + '\\s*[)）]').test(seg);
      if (!already) seg = '(' + num + ') ' + seg;
    }
    return seg;
  });
  return parts.join('\n\n');
}

function buildRecord(q, info) {
  const rec = { id: q.id };
  if (info.legacyId) rec.legacyId = info.legacyId;
  rec.year = q.year;
  rec.no = info.no;
  rec.type = q.type;
  if (info.srcPaper) rec.srcPaper = info.srcPaper;
  rec.score = info.score == null ? null : info.score;
  rec.stem = stemText(q, info.oldStem);
  rec.options = optionsOf(q);
  rec.answer = answerText(q);
  rec.solution = solutionText(q);
  if (info.atoms && info.atoms.length) rec.syllabusAtoms = info.atoms;
  if (q.year === PENDING_YEAR) rec.pending = true;
  return rec;
}

/** 转换后的文本兜底校验：不能残留 $ 定界符或 LaTeX 命令。 */
function assertCleanText(text, where) {
  const s = String(text || '');
  if (/\\[a-zA-Z]+/.test(s) || /\$/.test(s)) {
    fail('转换后仍残留 LaTeX（' + where + '）: ' + s.slice(0, 80));
  }
}

/** 某卷某年从新库哪些卷种取题（数组顺序：主卷种在前）。 */
function keysFor(pk, year) {
  const m = PACKAGE_KEYS[pk];
  if (year <= 1996) return m.early;
  if (year <= 2008) return m.mid;
  return m.late;
}

/* ---------------- 主流程 ---------------- */

function main() {
  const all = loadNewLibrary();
  const byId = new Map(all.map((q) => [q.id, q]));
  const archiveSeats = loadArchiveSeats();
  const { byPkNew, matchedNew, weak } = matchOldSeats(archiveSeats, all);

  const classify = fs.existsSync(CLASSIFY_FILE) ? readJson(CLASSIFY_FILE) : {};
  const classifyMap = classify.byId || classify;

  // 每个 (新题, 卷) 的归属信息
  const seatInfo = new Map(); // 'pk|newId' → {pk,newId,no,chapterCode,kpId,legacyId,score,atoms,oldStem,srcPaper}
  const needClass = [];
  for (const p of PAPERS) {
    for (const q of all) {
      const keys = keysFor(p.pk, q.year);
      const hitKey = keys.find((k) => q.index_by_paper && Object.prototype.hasOwnProperty.call(q.index_by_paper, k));
      if (!hitKey) continue;
      // 非本卷主卷种（如数一包里 1987–1996 数学Ⅱ 独有的题、数三包里的数学Ⅴ）：标出原卷种，避免题号撞车
      const srcPaper = hitKey !== keys[0] ? hitKey : '';
      const m = byPkNew.get(q.id + '|' + p.pk);
      const key = p.pk + '|' + q.id;
      if (m) {
        const old = m.seat.old;
        seatInfo.set(key, {
          pk: p.pk, newId: q.id, no: q.index_by_paper[hitKey],
          chapterCode: m.seat.chapterId, kpId: m.seat.kpId,
          legacyId: old.id, score: old.score == null ? null : old.score,
          atoms: old.syllabusAtoms || null, oldStem: old.stem, srcPaper,
        });
      } else {
        const kpId = classifyMap[String(q.id)];
        if (!kpId) { needClass.push(q.id + '|' + p.pk); continue; }
        if (!KP_CHAPTER.byPk[p.pk].has(kpId)) {
          fail('人工考点不适用于卷' + p.pk + '（题目 ' + q.id + ' → ' + kpId + '）');
        }
        seatInfo.set(key, {
          pk: p.pk, newId: q.id, no: q.index_by_paper[hitKey],
          chapterCode: KP_CHAPTER.byKp.get(kpId)[p.pk], kpId,
          legacyId: null, score: null, atoms: null, oldStem: '', srcPaper,
        });
      }
    }
  }
  if (needClass.length) {
    fail('以下 (新题, 卷) 缺人工考点（data/external/zhenti-jsonlib-classify.json）：' + needClass.slice(0, 20).join(', ') + (needClass.length > 20 ? ' …共 ' + needClass.length + ' 个' : ''));
  }

  // 组装三卷
  const papersOut = {};
  const idmap = { meta: { built: BUILT, note: '旧题库 id ↔ 新题库 id（按卷）；旧 id 跨卷共享，个别卷内冲突已由按卷映射解决' }, papers: {} };
  let grandTotal = 0;
  for (const p of PAPERS) {
    const order = chaptersOfPaper(p.pk);
    const collected = new Map(); // chapterCode → kpId → year → records[]
    const add = (code, kpId, year, rec) => {
      if (!collected.has(code)) collected.set(code, new Map());
      const kpMap = collected.get(code);
      if (!kpMap.has(kpId)) kpMap.set(kpId, { id: kpId, name: KP_INDEX.get(kpId).node.name, years: new Map() });
      const kpEntry = kpMap.get(kpId);
      if (!kpEntry.years.has(year)) kpEntry.years.set(year, []);
      kpEntry.years.get(year).push(rec);
    };
    const oldToNew = {};
    const newToOld = {};
    for (const q of all) {
      const info = seatInfo.get(p.pk + '|' + q.id);
      if (!info) continue;
      const rec = buildRecord(q, info);
      for (const t of [rec.stem, rec.answer, rec.solution].concat(Object.values(rec.options))) {
        assertCleanText(t, '题目 ' + q.id);
      }
      add(info.chapterCode, info.kpId, q.year, rec);
      if (info.legacyId) {
        oldToNew[info.legacyId] = q.id;
        newToOld[q.id] = info.legacyId;
      }
    }
    idmap.papers[p.name] = { vol: p.pk, oldToNew, newToOld };

    const chapters = [];
    let qTotal = 0;
    let kpTotal = 0;
    for (const ch of order) {
      const kpMap = collected.get(ch.code);
      if (!kpMap) continue;
      const kps = [...kpMap.values()]
        .sort((a, b) => KP_INDEX.get(a.id).order - KP_INDEX.get(b.id).order)
        .map((k) => {
          const years = [...k.years.entries()]
            .sort((a, b) => b[0] - a[0])
            .map(([year, qs]) => {
              const questions = qs.slice().sort((a, b) => (a.srcPaper ? 1 : 0) - (b.srcPaper ? 1 : 0) || (a.no || 0) - (b.no || 0) || a.id - b.id);
              return { year, questions };
            });
          const count = years.reduce((s, y) => s + y.questions.length, 0);
          qTotal += count;
          kpTotal += 1;
          return { kpId: k.id, kp: k.name, questionCount: count, years };
        });
      const chCount = kps.reduce((s, k) => s + k.questionCount, 0);
      chapters.push({ chapterId: ch.code, subject: ch.subject, chapter: ch.chapter, questionCount: chCount, kps });
    }
    grandTotal += qTotal;
    const meta = {
      title: '考研数学真题题库（1987–2027）· ' + p.name,
      paper: p.name,
      from: 1987,
      to: 2027,
      questionSeats: qTotal,
      chapters: chapters.length,
      kps: kpTotal,
      built: BUILT,
      textFormat: '纯文本（Unicode 数学符号，可直接在 WXML <text> 中显示）',
      order: '章节按官方大纲顺序 → 考点按 kp.js 顺序 → 年份倒序（2027→1987）→ 题号升序',
      sources: {
        '题目/答案/解析': 'data/external/zhenti-jsonlib/（题目+答案.json + 2027_考研数学真题_扫描.json）',
        '章节/考点': '旧库按题继承（data/external/qbank-archive-by-chapter）+ 新题人工判定（data/external/zhenti-jsonlib-classify.json）',
      },
      historyPapers: p.pk === '1' ? { '1987-1996': ['数学Ⅰ', '数学Ⅱ'] } : p.pk === '2' ? { '1987-1996': ['数学Ⅲ'] } : { '1987-1996': ['数学Ⅳ', '数学Ⅴ'] },
      notes: [
        '题目 id 即新库 id；legacyId 为旧题库题目 id（本机收藏/错题/学习记录按它迁移）',
        '2027 年为扫描版：pending:true，暂无答案与解析',
        '新库图片文件缺失，配图以 [图] / [图：描述] 文字占位',
      ],
    };
    papersOut[p.name] = { meta, paper: p.name, chapters };
    console.log('· ' + p.name + '：' + qTotal + ' 题次 / ' + chapters.length + ' 章 / ' + kpTotal + ' 考点（新匹配旧题 ' + Object.keys(newToOld).length + ' 道）');
  }

  // ---- 写出分卷与合并文件 ----
  fs.mkdirSync(OUT_DIR, { recursive: true });
  if (!NO_SPLIT) {
    const splitDir = path.join(OUT_DIR, 'qbank-by-chapter');
    fs.mkdirSync(splitDir, { recursive: true });
    for (const p of PAPERS) {
      const fp = path.join(splitDir, p.name + '.json');
      fs.writeFileSync(fp, JSON.stringify(papersOut[p.name]), 'utf8');
      console.log('✓ ' + fp + '  ' + (fs.statSync(fp).size / 1024).toFixed(0) + ' KB');
    }
  }
  const combined = {
    meta: {
      title: '考研数学真题题库（1987–2027）',
      papers: PAPERS.map((p) => p.name),
      questionSeats: grandTotal,
      built: BUILT,
      structure: 'papers[卷名].chapters[] → kps[] → years[] → questions[]',
      textFormat: '纯文本（Unicode 数学符号）',
    },
    papers: papersOut,
  };
  const combinedPath = path.join(OUT_DIR, 'qbank-by-chapter.json');
  fs.writeFileSync(combinedPath, JSON.stringify(combined), 'utf8');
  console.log('✓ ' + combinedPath + '  ' + (fs.statSync(combinedPath).size / 1024).toFixed(0) + ' KB（三卷合计 ' + grandTotal + ' 题次）');

  const idmapPath = path.join(OUT_DIR, 'qbank-idmap.json');
  fs.writeFileSync(idmapPath, JSON.stringify(idmap), 'utf8');
  console.log('✓ ' + idmapPath);

  // ---- packageExam：2009–2026 按 卷|年|题号 的真题详情 ----
  buildExamQbank(all);

  console.log('匹配统计：新库 ' + all.length + ' 题，旧库座位匹配到新题 ' + matchedNew.size + ' 道，弱匹配 ' + weak.length + ' 道' + (weak.length ? '：' + weak.map((w) => w.oldId + '→' + w.newId + '(' + w.score + ')').join(', ') : ''));
}

/* ---------------- packageExam（2009–2026） ---------------- */

function examStem(q) {
  let s = conv(q.stem);
  if (q.sub_questions && q.sub_questions.length) {
    for (const sq of q.sub_questions) s += '\n\n' + conv(sq.label) + ' ' + conv(sq.stem);
  }
  if (q.picture) s += '\n\n[图]';
  if (q.type === '选择题') {
    const opts = ['A', 'B', 'C', 'D'].map((k) => '(' + k + ') ' + conv((q.options || {})[k] || '')).join(' ');
    s += ' ' + opts;
  }
  return s;
}

function buildExamQbank(all) {
  if (!fs.existsSync(EXAM_KP_FILE)) fail('缺少 data/external/exam-kp.json（packageExam 考点映射快照）');
  const kpMap = readJson(EXAM_KP_FILE);
  const byVolYearNo = new Map();
  for (const q of all) {
    if (q.year < 2009 || q.year > 2026) continue;
    for (const [paperKey, no] of Object.entries(q.index_by_paper || {})) {
      const vol = { '数学一': '1', '数学二': '2', '数学三': '3' }[paperKey];
      if (!vol) continue;
      byVolYearNo.set(vol + '|' + q.year + '|' + no, q);
    }
  }
  const out = {};
  const missing = [];
  for (const key of Object.keys(kpMap)) {
    const q = byVolYearNo.get(key);
    if (!q) { missing.push(key); continue; }
    out[key] = {
      s: examStem(q),
      a: answerText(q),
      sol: solutionText(q),
      kp: kpMap[key],
    };
  }
  if (missing.length) fail('packageExam 坐标在新库找不到: ' + missing.slice(0, 10).join(', ') + ' 共 ' + missing.length + ' 条');
  const fp = path.join(OUT_DIR, 'exam-qbank.json');
  fs.writeFileSync(fp, JSON.stringify(out), 'utf8');
  console.log('✓ ' + fp + '  ' + Object.keys(out).length + ' 条 / ' + (fs.statSync(fp).size / 1024).toFixed(0) + ' KB');
}

main();

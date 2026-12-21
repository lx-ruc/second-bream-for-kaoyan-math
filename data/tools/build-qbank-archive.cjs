#!/usr/bin/env node
/**
 * 旧题库（1987–2026，旧题 id）归档构建脚本——已被 build-qbank-from-jsonlib.cjs 取代，勿再用于小程序。
 *
 * 2026-12-21 起小程序真题库主数据切到新 JSON 库（data/external/zhenti-jsonlib/），由
 * build-qbank-from-jsonlib.cjs 重建；本脚本只在需要复现旧库归档（匹配旧 id / 考点分类 /
 * [图：描述] 占位）时运行，产物写到带 archive 的名字，不会覆盖现行题库。
 *
 * 输出：
 *   data/external/qbank-archive-by-chapter.json          三卷合并（顶层 papers: 数学一/二/三）
 *   data/external/qbank-archive-by-chapter/数学一.json   分卷文件
 *   data/external/qbank-archive-by-chapter/数学二.json
 *   data/external/qbank-archive-by-chapter/数学三.json
 *
 * 数据来源：
 *   1987–2008：anno-1987.json / anno-1987-solutions.json / anno-1987-labels.json
 *   2009–2026：all_questions.json（题干/选项）、v2/data/jj.json（答案/解析/考点）、
 *             v2/data/exams.json（题型/分值）、v2/raw/jj/*.json（未截断的答案）
 *   章节与考点：mp/data/kp.js（100 个真题考点，含分卷章节）+ mp/data/syllabus.js（官方章名与章序）
 *
 * 文本：全部转成可直接在 WXML <text> 显示的 Unicode 纯文本（见 lib/tex-to-plain.cjs）。
 *
 * 用法：node data/tools/build-qbank-archive.cjs [--out <目录>] [--no-split]
 */
'use strict';

const fs = require('fs');
const path = require('path');
const { texToPlain } = require('./lib/tex-to-plain.cjs');
const { wrapBareMath } = require('./lib/jj-text.cjs');

const ROOT = path.resolve(__dirname, '..', '..');
const DATA = path.join(ROOT, 'data', 'external');
const BRAIN = path.join(ROOT, '考研数学第二大脑');
const MP = path.join(BRAIN, 'mp');

function arg(flag, dflt) {
  const i = process.argv.indexOf(flag);
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : dflt;
}
const OUT_DIR = path.resolve(arg('--out', DATA));
const NO_SPLIT = process.argv.includes('--no-split');
const BUILT = '2026-12-16';

const PAPERS = [
  { pk: '1', name: '数学一', exam: '数一' },
  { pk: '2', name: '数学二', exam: '数二' },
  { pk: '3', name: '数学三', exam: '数三' },
];
const VOL_EXAM = { '1': '数一', '2': '数二', '3': '数三' };
const SUBJECT_ORDER = ['calc', 'linear', 'prob'];

function fail(msg) {
  console.error('✗ ' + msg);
  process.exit(1);
}

function readJson(p) {
  return JSON.parse(fs.readFileSync(p, 'utf8'));
}

function stripOrdinal(t) {
  return String(t || '').replace(/^[一二三四五六七八九十]+、/, '').trim();
}

/* ---------------- 章节 / 考点映射 ---------------- */

const SYL = require(path.join(MP, 'data', 'syllabus.js'));
const KP = require(path.join(MP, 'data', 'kp.js'));
const KP_NODES = KP.nodes || [];
const KP_INDEX = new Map(KP_NODES.map((n, i) => [n.id, { node: n, order: i }]));

const TITLE_IDX = {};
for (const c of SYL.chapters || []) {
  for (const [exam, title] of Object.entries(c.titles || {})) {
    TITLE_IDX[exam] = TITLE_IDX[exam] || {};
    TITLE_IDX[exam][stripOrdinal(title)] = c.code;
  }
}

// kp.js 的分卷章节名与官方大纲章名的少量差异，显式处理，不做模糊匹配。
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

const SUBJECT_NAME = { calc: '高等数学', linear: '线性代数', prob: '概率论与数理统计' };

function chaptersOfPaper(paper) {
  const out = [];
  for (const key of SUBJECT_ORDER) {
    for (const c of SYL.chapters || []) {
      if (c.subjectKey !== key || (c.exams || []).indexOf(paper.exam) < 0) continue;
      out.push({ code: c.code, subject: SUBJECT_NAME[key], chapter: (c.titles || {})[paper.exam] || c.code });
    }
  }
  // 数三 1995 年真题考过假设检验（现行数三大纲已不考），单独归为一个历史章节。
  if (paper.pk === '3') {
    out.push({
      code: 'P8H',
      subject: SUBJECT_NAME.prob,
      chapter: '八、假设检验（历史真题）',
      note: '1995 年数三真题，现行数三大纲不含假设检验',
    });
  }
  return out;
}

/* ---------------- 文本清理 ---------------- */

function replaceFigures(s) {
  return String(s || '')
    .replace(/\r\n/g, '\n')
    .replace(/!\[([^\]]*)\]\(([^)]+)\)/g, (m, alt) => {
      const a = String(alt || '').trim();
      return a ? '[图：' + a + ']' : '[图]';
    });
}

// 判断文本是否已经带数学定界符（$...$ / \(...\) / \[...\]）。
// 注意矩阵行距 \\[2pt] 里也含 "[\" 子串，所以要求前面的字符不是反斜杠。
function hasMathDelimiter(s) {
  return /\$/.test(s) || /(^|[^\\])\\\(/.test(s) || /(^|[^\\])\\\[/.test(s);
}

function plainMixed(s) {
  const src = replaceFigures(s);
  // 2009–2026 的答案/解析是「中文 + 裸 LaTeX」，先包上 $...$ 再转纯文本；
  // 已有定界符的文本直接转。
  return texToPlain(hasMathDelimiter(src) ? src : wrapBareMath(src));
}

function plainDelimited(s) {
  return texToPlain(replaceFigures(s));
}

function plainBare(s) {
  return texToPlain(wrapBareMath(replaceFigures(s)));
}

// 1987–2008 的解析开头带「【大纲知识点】……」。去掉前缀，考点信息保留在 syllabusAtoms。
function stripSyllabusPrefix(solText, atomIds, atoms) {
  let s = String(solText || '').replace(/\r\n/g, '\n');
  if (!s.startsWith('【大纲知识点】')) return s;
  s = s.slice('【大纲知识点】'.length);
  const texts = (atomIds || []).map((id) => (atoms[id] ? atoms[id].text : id));
  const head = s.slice(0, 300);
  const firstDollar = head.indexOf('$');
  const nl = head.indexOf('\n');
  const period = head.indexOf('。');
  let cut = -1;
  if (nl >= 0 && (firstDollar < 0 || nl < firstDollar)) cut = nl + 1;
  else if (period >= 0 && (firstDollar < 0 || period < firstDollar)) cut = period + 1;
  if (cut > 0) return s.slice(cut).replace(/^\s+/, '');

  let pos = 0;
  for (const t of texts) {
    const idx = s.indexOf(t, pos);
    if (idx >= 0) pos = idx + t.length;
  }
  if (pos > 0) {
    let rest = s.slice(pos).replace(/^[\s。；;]+/, '');
    // 少数前缀里的原子名带 $...$（如 p 级数），再做一次去掉 $ 的匹配
    const plainAtom = texts.find((t) => rest.replace(/\$/g, '').startsWith(t));
    if (plainAtom) {
      const noDollar = rest.replace(/\$/g, '');
      const p = noDollar.indexOf('。');
      const n = noDollar.indexOf('\n');
      if (p >= 0 || n >= 0) {
        const idx = Math.min(p >= 0 ? p + 1 : Infinity, n >= 0 ? n + 1 : Infinity);
        // 在原始 rest 中按去 $ 后的位置定位：逐字符计数
        let count = 0;
        let cut2 = rest.length;
        for (let k = 0; k < rest.length; k += 1) {
          if (rest[k] !== '$') {
            if (count === idx) { cut2 = k; break; }
            count += 1;
          }
        }
        rest = rest.slice(cut2).replace(/^\s+/, '');
      }
    }
    return rest;
  }
  return s;
}

/* ---------------- 读取 2009–2026 原始精讲（取未截断答案） ---------------- */

function loadRawAnswers() {
  const dir = path.join(BRAIN, 'v2', 'raw', 'jj');
  const map = new Map();
  if (!fs.existsSync(dir)) return map;
  const files = fs.readdirSync(dir).filter((f) => f.endsWith('.json'));
  for (const f of files) {
    let doc;
    try {
      doc = readJson(path.join(dir, f));
    } catch (e) {
      continue;
    }
    const content = doc && doc.content ? String(doc.content) : '';
    if (!content) continue;
    const matches = [];
    const re = /(\d{4})\s*·\s*第\s*(\d+)\s*题\s*题目（([^）]*)）/g;
    let m;
    while ((m = re.exec(content))) matches.push({ y: Number(m[1]), no: Number(m[2]), head: m[3], start: m.index, end: re.lastIndex });
    for (let i = 0; i < matches.length; i += 1) {
      const cur = matches[i];
      const segStart = cur.end;
      const segEnd = i + 1 < matches.length ? matches[i + 1].start : content.length;
      const seg = content.slice(segStart, segEnd);
      const ai = seg.indexOf('答案：');
      if (ai < 0) continue;
      const si = seg.indexOf('解析：', ai + 3);
      const ans = (si >= 0 ? seg.slice(ai + 3, si) : seg.slice(ai + 3)).trim();
      if (!ans) continue;
      const vm = cur.head.match(/数学([一二三])/);
      if (!vm) continue;
      const vol = { '一': '1', '二': '2', '三': '3' }[vm[1]];
      const key = vol + '|' + cur.y + '|' + cur.no;
      if (!map.has(key)) map.set(key, ans);
    }
  }
  return map;
}

/* ---------------- 主流程 ---------------- */

function main() {
  const anno = readJson(path.join(DATA, 'anno-1987.json'));
  const solFile = readJson(path.join(DATA, 'anno-1987-solutions.json'));
  const labels = readJson(path.join(DATA, 'anno-1987-labels.json'));
  const allQuestions = readJson(path.join(DATA, 'all_questions.json'));
  const jjDocs = readJson(path.join(BRAIN, 'v2', 'data', 'jj.json')).docs;
  const exams = readJson(path.join(BRAIN, 'v2', 'data', 'exams.json')).exams;
  const rawAnswers = loadRawAnswers();

  const atoms = solFile.atoms || {};
  const solutions = solFile.qs || {};
  const labelMap = (labels && labels.labels) || {};

  // 1987–2008 个别题源数据缺该卷题号（如 1990 数一填空第 1 题 #1212 的 n['1'] 为 null），
  // 按同卷同年题号缺的那个正整数补上。
  const missingNoCache = new Map();
  function inferNo(q, pk) {
    const k = q.y + '|' + pk;
    if (!missingNoCache.has(k)) {
      const used = new Set();
      for (const x of anno.qs || []) {
        if (x.y !== q.y || !(x.p || []).includes(pk)) continue;
        const n = x.n && x.n[pk];
        if (typeof n === 'number' && n > 0) used.add(n);
      }
      let max = 0;
      for (const n of used) if (n > max) max = n;
      const gaps = [];
      for (let n = 1; n <= max; n += 1) if (!used.has(n)) gaps.push(n);
      missingNoCache.set(k, gaps);
    }
    const gaps = missingNoCache.get(k);
    return gaps.length === 1 ? gaps[0] : null;
  }

  // 试卷 coords → all_questions（2009–2026）
  const aqByPaperNo = new Map();
  for (const x of allQuestions) {
    if (Number(x.year) < 2009) continue;
    for (const [p, no] of Object.entries(x.indexByPaper || {})) {
      aqByPaperNo.set(p + '|' + Number(x.year) + '|' + Number(no), x);
    }
  }
  const examByKey = new Map(exams.map((e) => [String(e.vol) + '|' + Number(e.y) + '|' + Number(e.no), e]));

  // 逐卷收集（chapterCode → kpId → year → question[]）
  const collected = {};
  for (const paper of PAPERS) {
    collected[paper.pk] = new Map();
    const add = (chapterCode, kpId, year, question) => {
      if (!collected[paper.pk].has(chapterCode)) collected[paper.pk].set(chapterCode, new Map());
      const kpMap = collected[paper.pk].get(chapterCode);
      if (!kpMap.has(kpId)) kpMap.set(kpId, { id: kpId, name: KP_INDEX.get(kpId).node.name, years: new Map() });
      const kpEntry = kpMap.get(kpId);
      if (!kpEntry.years.has(year)) kpEntry.years.set(year, []);
      kpEntry.years.get(year).push(question);
    };

    /* ---- 1987–2008 ---- */
    for (const q of anno.qs || []) {
      if (!(q.p || []).includes(paper.pk)) continue;
      const sol = solutions[String(q.i)];
      if (!sol) fail('缺少 1987–2008 答案：#' + q.i);
      const label = labelMap[String(q.i)];
      if (!label) fail('缺少 1987–2008 考点标签：#' + q.i);
      const kIds = Array.isArray(label.k) ? label.k.slice() : [label.k];
      // 旧题可能同时出现在多卷，标签给多个 kp；按该卷有章节归属的 kp 取一个
      const fit = kIds.filter((k) => {
        const kp = KP_INDEX.get(k);
        return kp && kp.node.chap && kp.node.chap[paper.pk] && chapterCodeOf(kp.node, paper.pk);
      });
      if (fit.length !== 1) {
        fail('1987–2008 考点归属不唯一：#' + q.i + ' ' + paper.name + ' → ' + kIds.join(',') + '（命中 ' + fit.length + '）');
      }
      const kpId = fit[0];
      const chapterCode = chapterCodeOf(KP_INDEX.get(kpId).node, paper.pk);
      if (!chapterCode) fail('无法映射章节：' + kpId + ' ' + paper.name);

      const opts = {};
      for (const [k, v] of Object.entries(q.o || {})) opts[k] = plainMixed(v);
      const atomIds = sol.atoms || [];
      let no = q.n ? q.n[paper.pk] : null;
      if (typeof no !== 'number') no = inferNo(q, paper.pk);
      if (typeof no !== 'number') fail('无法确定题号：#' + q.i + ' ' + paper.name);
      const question = {
        id: q.i,
        year: q.y,
        no,
        type: q.t,
        score: null,
        stem: plainMixed(q.s),
        options: opts,
        answer: plainMixed(sol.a),
        solution: plainMixed(stripSyllabusPrefix(sol.sol, atomIds, atoms)),
      };
      if (atomIds.length) {
        question.syllabusAtoms = atomIds.map((id) => ({ id, text: atoms[id] ? atoms[id].text : id }));
      }
      add(chapterCode, kpId, q.y, question);
    }

    /* ---- 2009–2026 ---- */
    for (const d of jjDocs) {
      if (String(d.vol) !== paper.pk) continue;
      for (const jq of d.qs || []) {
        const y = Number(jq.y);
        const no = Number(jq.no);
        const key = paper.pk + '|' + y + '|' + no;
        const aq = aqByPaperNo.get(paper.name + '|' + y + '|' + no);
        const exam = examByKey.get(key);
        if (!aq) fail('缺少 2009–2026 题干：' + paper.name + ' ' + y + ' 第 ' + no + ' 题');
        if (!exam) fail('缺少 2009–2026 考试信息：' + paper.name + ' ' + y + ' 第 ' + no + ' 题');
        const kpEntry = KP_INDEX.get(d.kp);
        if (!kpEntry) fail('未知考点：' + d.kp);
        const chapterCode = chapterCodeOf(kpEntry.node, paper.pk);
        if (!chapterCode) fail('无法映射章节：' + d.kp + ' ' + paper.name);

        const opts = {};
        for (const [k, v] of Object.entries(aq.options || {})) opts[k] = plainMixed(v);
        const ansRaw = rawAnswers.has(key) ? rawAnswers.get(key) : jq.ans;
        const question = {
          id: aq.id,
          year: y,
          no,
          type: aq.type || ({ '选择': '选择题', '填空': '填空题', '解答': '解答题' }[exam.t] || exam.t),
          score: typeof exam.sc === 'number' ? exam.sc : null,
          stem: plainMixed(aq.stem),
          options: opts,
          answer: plainMixed(ansRaw),
          solution: plainMixed(jq.sol),
        };
        add(chapterCode, d.kp, y, question);
      }
    }
  }

  /* ---- 组装输出 ---- */
  const papersOut = {};
  let grandTotal = 0;
  for (const paper of PAPERS) {
    const order = chaptersOfPaper(paper);
    const chapterMap = collected[paper.pk];
    const chapters = [];
    let qTotal = 0;
    let kpTotal = 0;
    for (const ch of order) {
      const kpMap = chapterMap.get(ch.code);
      if (!kpMap) continue;
      const kps = [...kpMap.values()]
        .sort((a, b) => KP_INDEX.get(a.id).order - KP_INDEX.get(b.id).order)
        .map((k) => {
          const years = [...k.years.entries()]
            .sort((a, b) => b[0] - a[0])
            .map(([year, qs]) => {
              const questions = qs.slice().sort((a, b) => (a.no || 0) - (b.no || 0) || String(a.id).localeCompare(String(b.id)));
              return { year, questions };
            });
          const count = years.reduce((s, y) => s + y.questions.length, 0);
          qTotal += count;
          kpTotal += 1;
          return { kpId: k.id, kp: k.name, questionCount: count, years };
        });
      const chCount = kps.reduce((s, k) => s + k.questionCount, 0);
      const chapterOut = {
        chapterId: ch.code,
        subject: ch.subject,
        chapter: ch.chapter,
        questionCount: chCount,
        kps,
      };
      if (ch.note) chapterOut.note = ch.note;
      chapters.push(chapterOut);
    }
    grandTotal += qTotal;
    const meta = {
      title: '考研数学真题题库（1987–2026）· ' + paper.name,
      paper: paper.name,
      from: 1987,
      to: 2026,
      questionSeats: qTotal,
      chapters: chapters.length,
      kps: kpTotal,
      built: BUILT,
      textFormat: '纯文本（Unicode 数学符号，可直接在 WXML <text> 中显示）',
      order: '章节按官方大纲顺序 → 考点按 kp.js 顺序 → 年份倒序（2026→1987）→ 题号升序',
      sources: {
        '1987-2008': 'data/external/anno-1987*.json',
        '2009-2026': 'data/external/all_questions.json + v2/data/jj.json + v2/raw/jj',
      },
    };
    papersOut[paper.name] = { meta, paper: paper.name, chapters };
    console.log('· ' + paper.name + '：' + qTotal + ' 题 / ' + chapters.length + ' 章 / ' + kpTotal + ' 考点');
  }

  // 每卷独立文件
  if (!NO_SPLIT) {
    const splitDir = path.join(OUT_DIR, 'qbank-archive-by-chapter');
    fs.mkdirSync(splitDir, { recursive: true });
    for (const paper of PAPERS) {
      const p = path.join(splitDir, paper.name + '.json');
      fs.writeFileSync(p, JSON.stringify(papersOut[paper.name]), 'utf8');
      console.log('✓ ' + p + '  ' + (fs.statSync(p).size / 1024).toFixed(0) + ' KB');
    }
  }

  // 合并文件（顶层分为 数学一 / 数学二 / 数学三）
  const combined = {
    meta: {
      title: '考研数学真题题库（1987–2026）',
      papers: PAPERS.map((p) => p.name),
      questionSeats: grandTotal,
      built: BUILT,
      structure: 'papers[卷名].chapters[] → kps[] → years[] → questions[]',
      textFormat: '纯文本（Unicode 数学符号）',
    },
    papers: papersOut,
  };
  fs.mkdirSync(OUT_DIR, { recursive: true });
  const combinedPath = path.join(OUT_DIR, 'qbank-archive-by-chapter.json');
  fs.writeFileSync(combinedPath, JSON.stringify(combined), 'utf8');
  console.log('✓ ' + combinedPath + '  ' + (fs.statSync(combinedPath).size / 1024).toFixed(0) + ' KB（三卷合计 ' + grandTotal + ' 题）');
}

main();

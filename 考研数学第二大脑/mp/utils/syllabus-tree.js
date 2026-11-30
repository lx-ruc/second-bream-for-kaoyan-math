/**
 * 大纲四层树：章 → 原子考点 → 标准思路（真题考点 fam）→ 真题。
 *
 * 纯函数，不依赖 wx，可在 Node 下直接测（scripts/test-syllabus-tree.js）。
 *
 * 主轴是官方大纲（data/syllabus.js）：章名、章序、「考试内容」条目全部原文，
 * 条目按「；」拆成原子考点，不改写、不另造。
 *
 * 结构归属与热度分离：本模块只回答「某大纲考点下挂哪些真题考点、这些真题考点
 * 在某卷有哪些标准思路（fam）与出场题目（qs + stem）」。不读 prior/kpPrior，
 * 不产出任何冷热/重要性判断；两棵树不互校。
 *
 * 映射来源 data/syllabus-kp-map.js，人工建表；这里不做任何关键词匹配。
 * 没映射、映射到本卷不出题、fam 缺本卷、qs 为空——一律返回空数组，由页面如实显示「暂无」。
 */
const SYL = require('../data/syllabus.js');
const KP = require('../data/kp.js');
const STEM = require('../data/stem.js');
const MAP = require('../data/syllabus-kp-map.js');

const VOLS = ['1', '2', '3'];
const VOL_EXAM = { '1': '数一', '2': '数二', '3': '数三' };
const EXAM_VOL = { '数一': '1', '数二': '2', '数三': '3' };
const SUBJECT_ORDER = ['calc', 'linear', 'prob'];

const EMPTY_TEXT = '本考点真题库暂无对应题目';

const KP_BY_ID = {};
(KP.nodes || []).forEach(function (n) { KP_BY_ID[n.id] = n; });

// 题干索引：`${kpId}|${vol}` → { `${y}-${o}`: {y,o,s,a} }
const STEM_IDX = {};
Object.keys(STEM || {}).forEach(function (k) {
  const idx = {};
  (STEM[k] || []).forEach(function (it) { idx[it.y + '-' + it.o] = it; });
  STEM_IDX[k] = idx;
});

/**
 * 真题树章名 → 大纲章编码的已知别名（真题树 chap 字段与大纲转录稿章名的差异，人工核对）。
 * 其余章名按「去掉序号后与大纲各卷章名逐字相等」解析；解析不到就是章归属不明，不建映射。
 */
const CHAP_ALIAS = {
  '数一|矩阵的特征值与特征向量': ['L5'],       // 大纲：矩阵的特征值和特征向量（与/和）
  '数一|参数估计与假设检验': ['P7', 'P8'],       // 真题树合为一章；大纲拆为「参数估计」「假设检验」两章
  '数三|多维随机变量及其分布': ['P3'],          // 大纲数三章名：多维随机变量的分布（syllabus notes 已注明）
};

/* ---------------- 原子考点 ---------------- */

function splitAtoms(text) {
  return String(text || '').split(/[；;]/).map(function (s) { return s.trim(); }).filter(Boolean);
}

let ATOMS = null;
let ATOM_BY_ID = null;

/**
 * 241 个原子考点。id 规则：
 *  - common：`${章code}-${序号}`，序号为该章 common 条目拆分后的顺序号（H2-4）
 *  - 卷别专属：`${章code}-S${卷}-${序号}`（H2-S1-1 = 数一专属第 1 条）
 */
function atoms() {
  if (ATOMS) return ATOMS;
  const out = [];
  (SYL.chapters || []).forEach(function (c) {
    const exams = (c.exams || []).slice();
    const titles = c.titles || {};
    let seq = 0;
    (c.pointsCommon || []).forEach(function (entry) {
      splitAtoms(entry).forEach(function (text) {
        seq += 1;
        out.push({ id: c.code + '-' + seq, seq: seq, code: c.code, text: text,
          kind: 'common', exam: exams.slice(), titles: titles });
      });
    });
    VOLS.forEach(function (v) {
      const exam = VOL_EXAM[v];
      let s = 0;
      (((c.pointsByExam || {})[exam]) || []).forEach(function (entry) {
        splitAtoms(entry).forEach(function (text) {
          s += 1;
          out.push({ id: c.code + '-S' + v + '-' + s, seq: s, code: c.code, text: text,
            kind: 'exam', exam: [exam], titles: titles });
        });
      });
    });
  });
  ATOMS = out;
  ATOM_BY_ID = {};
  out.forEach(function (a) { ATOM_BY_ID[a.id] = a; });
  return out;
}

function atomById(id) {
  atoms();
  return ATOM_BY_ID[id] || null;
}

/**
 * 该原子考点在某卷下映射到的真题考点 id（去重、保序）。
 * 映射值可写成 `"Kxxxx"`（该真题考点适用的所有卷）或 `"Kxxxx@卷"`（只在该卷生效，
 * 用于真题树把不同卷的题归到不同名称考点的场合）。
 */
function mapKpIds(atomId, vol) {
  const list = Array.isArray(MAP[atomId]) ? MAP[atomId] : [];
  const seen = {};
  const out = [];
  list.forEach(function (item) {
    const m = String(item || '').match(/^([A-Za-z0-9]+)(?:@([123]))?$/);
    if (!m) return;
    if (m[2] && m[2] !== vol) return;
    const k = m[1];
    if (!KP_BY_ID[k] || seen[k]) return;
    seen[k] = 1;
    out.push(k);
  });
  return out;
}

/* ---------------- 真题考点 → 视图 ---------------- */

/**
 * 某真题考点在某卷下的视图：标准思路 fam[vol] + 出场记录 qs（该卷）+ 题干。
 * 任何一环缺失都返回空数组，不崩、不猜。
 */
function kpView(node, vol) {
  if (!node || !vol) return null;
  if (String(node.scope || '').indexOf(vol) < 0) return null;
  const fams = (((node.fam || {})[vol]) || []).map(function (f) {
    return { n: f.n, t: f.t || '' };
  });
  const idx = STEM_IDX[node.id + '|' + vol] || {};
  const qs = (node.qs || [])
    .filter(function (q) { return q && q[0] === vol; })
    .slice()
    .sort(function (a, b) { return b[1] - a[1] || a[2] - b[2]; })
    .map(function (q) {
      const st = idx[q[1] + '-' + q[2]] || null;
      return {
        k: q[1] + '-' + q[2], vol: q[0], y: q[1], o: q[2], t: q[3], sc: q[4],
        has: q[5] === 1 && !!st && !!st.s,
        stem: st && st.s ? st.s : '',
      };
    });
  return { id: node.id, name: node.name || '', fams: fams, qs: qs,
    famCount: fams.length, qCount: qs.length };
}

function kpViewById(kpId, vol) {
  return kpView(KP_BY_ID[kpId], vol);
}

/** 原子考点在某卷下的完整详情（给页面展开用）。 */
function atomDetail(atomId, vol) {
  const a = atomById(atomId);
  if (!a || !vol || a.exam.indexOf(VOL_EXAM[vol]) < 0) return null;
  const kps = [];
  mapKpIds(atomId, vol).forEach(function (k) {
    const v = kpViewById(k, vol);
    if (v) kps.push(v);
  });
  let famCount = 0;
  let qCount = 0;
  kps.forEach(function (k) { famCount += k.famCount; qCount += k.qCount; });
  return {
    id: a.id, code: a.code, text: a.text, kind: a.kind, exam: a.exam.slice(),
    kpIds: kps.map(function (k) { return k.id; }), kps: kps,
    famCount: famCount, qCount: qCount, empty: qCount === 0, emptyText: EMPTY_TEXT,
  };
}

/* ---------------- 整树 ---------------- */

function subjectName(key, exam) {
  const s = (SYL.subjects || []).filter(function (x) { return x.key === key; })[0];
  if (!s) return key;
  return (s.examNames && s.examNames[exam]) || s.name;
}

/**
 * 按卷构建四层树。只含该卷的大纲章与该卷适用的原子考点；
 * 每个原子考点带 kpIds / kps（含 fams、qs+题干）/ qCount。
 * 没映射的原子考点照样列出（qCount=0），页面显示「暂无」，不隐藏、不编造。
 */
function buildTree(vol) {
  const exam = VOL_EXAM[vol];
  if (!exam) return null;
  const all = atoms();
  const byCode = {};
  all.forEach(function (a) {
    if (a.exam.indexOf(exam) < 0) return;
    (byCode[a.code] = byCode[a.code] || []).push(atomDetail(a.id, vol));
  });
  const subjects = [];
  SUBJECT_ORDER.forEach(function (key) {
    const chapters = [];
    (SYL.chapters || []).forEach(function (c) {
      if (c.subjectKey !== key || (c.exams || []).indexOf(exam) < 0) return;
      const list = byCode[c.code] || [];
      let idx = 0;
      list.forEach(function (a) { idx += 1; a.idx = idx; });
      let mappedCount = 0;
      let qCount = 0;
      list.forEach(function (a) { if (a.qCount > 0) mappedCount += 1; qCount += a.qCount; });
      chapters.push({
        code: c.code, title: (c.titles || {})[exam] || c.code,
        notes: c.notes || '', atoms: list, atomCount: list.length,
        mappedCount: mappedCount, qCount: qCount,
      });
    });
    if (!chapters.length) return;
    subjects.push({ key: key, name: subjectName(key, exam), chapters: chapters, chapterCount: chapters.length });
  });

  let atomCount = 0;
  let mappedCount = 0;
  let listed = 0;
  const uniq = {};
  let chapterCount = 0;
  subjects.forEach(function (s) {
    chapterCount += s.chapters.length;
    s.chapters.forEach(function (c) {
      atomCount += c.atomCount;
      mappedCount += c.mappedCount;
      c.atoms.forEach(function (a) {
        listed += a.qCount;
        a.kps.forEach(function (k) {
          k.qs.forEach(function (q) { uniq[q.y + '|' + q.o] = 1; });
        });
      });
    });
  });
  return {
    vol: vol, exam: exam, subjects: subjects,
    summary: {
      chapterCount: chapterCount, atomCount: atomCount, mappedCount: mappedCount,
      listed: listed, uniqueQ: Object.keys(uniq).length,
    },
  };
}

/* ---------------- 搜索（只隐藏不重排） ---------------- */

/** 命中的原子考点 id（按树内原顺序返回）：搜原子考点原文、真题考点名、真题题干。 */
function visibleAtomIds(tree, kw) {
  const k = String(kw || '').trim().toLowerCase();
  const out = [];
  if (!tree) return out;
  tree.subjects.forEach(function (s) {
    s.chapters.forEach(function (c) {
      c.atoms.forEach(function (a) {
        if (!k) { out.push(a.id); return; }
        if (a.text.toLowerCase().indexOf(k) >= 0) { out.push(a.id); return; }
        const hitKp = a.kps.some(function (kp) { return (kp.name || '').toLowerCase().indexOf(k) >= 0; });
        if (hitKp) { out.push(a.id); return; }
        const hitQ = a.kps.some(function (kp) {
          return kp.qs.some(function (q) { return (q.stem || '').toLowerCase().indexOf(k) >= 0; });
        });
        if (hitQ) out.push(a.id);
      });
    });
  });
  return out;
}

/* ---------------- 反查 ---------------- */

/** 真题树章名 → 大纲章编码（只解析，不猜）。 */
function stripOrdinal(t) {
  return String(t || '').replace(/^[一二三四五六七八九十]+、/, '').trim();
}

let TITLE_INDEX = null;
function titleIndex() {
  if (TITLE_INDEX) return TITLE_INDEX;
  const idx = {};
  (SYL.chapters || []).forEach(function (c) {
    Object.keys(c.titles || {}).forEach(function (e) {
      idx[e] = idx[e] || {};
      idx[e][stripOrdinal(c.titles[e])] = c.code;
    });
  });
  TITLE_INDEX = idx;
  return idx;
}

function kpChapterCodes(kpId, vol) {
  const node = KP_BY_ID[kpId];
  const exam = VOL_EXAM[vol];
  if (!node || !exam || !node.chap || !node.chap[vol]) return [];
  const name = stripOrdinal(node.chap[vol]);
  const alias = CHAP_ALIAS[exam + '|' + name];
  if (alias) return alias.slice();
  const code = ((titleIndex()[exam] || {})[name]);
  return code ? [code] : [];
}

/**
 * 反查：某真题考点映射到了哪些大纲原子考点（供考点页「在大纲中的位置」）。
 * 返回 [{id, code, text, chapterTitle, vols}]，vols 为该原子考点与该真题考点同时适用的卷。
 */
function kpAtoms(kpId) {
  const node = KP_BY_ID[kpId];
  if (!node) return [];
  const out = [];
  const pos = {};
  atoms().forEach(function (a) {
    const vols = [];
    a.exam.forEach(function (e) {
      const v = EXAM_VOL[e];
      if (mapKpIds(a.id, v).indexOf(kpId) >= 0 && String(node.scope || '').indexOf(v) >= 0) vols.push(v);
    });
    if (!vols.length) return;
    const key = a.id;
    if (pos[key] === undefined) {
      pos[key] = out.length;
      out.push({ id: a.id, code: a.code, text: a.text, kind: a.kind,
        chapterTitle: a.titles[a.exam[0]] || a.code, vols: [] });
    }
    vols.forEach(function (v) {
      if (out[pos[key]].vols.indexOf(v) < 0) out[pos[key]].vols.push(v);
    });
  });
  return out;
}

module.exports = {
  VOLS: VOLS,
  VOL_EXAM: VOL_EXAM,
  EMPTY_TEXT: EMPTY_TEXT,
  atoms: atoms,
  atomById: atomById,
  mapKpIds: mapKpIds,
  kpView: kpView,
  kpViewById: kpViewById,
  atomDetail: atomDetail,
  buildTree: buildTree,
  visibleAtomIds: visibleAtomIds,
  kpChapterCodes: kpChapterCodes,
  kpAtoms: kpAtoms,
};

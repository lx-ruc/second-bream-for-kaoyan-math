/**
 * 按「章节 → 考点 → 年份 → 题目」组织的真题题库：共享纯逻辑 + 本机学习记录。
 *
 * 数据本体在各卷分包（packageBank1/2/3）的 data/qbank.js：
 *   - 每卷约 0.95MB，三卷合计 2.8MB，超过微信单个分包 2MB 上限，所以按卷拆三个分包；
 *   - 三个分包的页面代码由 scripts/build-bank-packages.js 从同一份模板生成，不手抄三份。
 *
 * 本文件在主包，不直接 require 任何分包数据；所有函数显式接收 bank 对象，
 * 这样既方便单测，也不会让主包因为引用了分包模块而白屏。
 *
 * 存储一律由调用方注入（页面传 wx，测试传 mock），键都带 qbank 前缀，不与其它模块混用：
 *   ekb.qbank.vol        上一次在题库首页看的卷别（1/2/3）
 *   ekb.qbank.fav.v1     收藏 { '1': [id...], '2': [...], '3': [...] }
 *   ekb.qbank.wrong.v1   错题本，结构同上
 *   ekb.qbank.seen.v1    学习记录 { '1': [{id, ts}...], ... }，最近在前，有上限
 *   ekb.qbank.migrated.v2 旧题号迁移标记 { '1': true, ... }
 */

const PAPERS = [
  { k: '1', n: '数学一', short: '数一', root: 'packageBank1' },
  { k: '2', n: '数学二', short: '数二', root: 'packageBank2' },
  { k: '3', n: '数学三', short: '数三', root: 'packageBank3' },
];

const VOL_KEY = 'ekb.qbank.vol';
const FAV_KEY = 'ekb.qbank.fav.v1';
const WRONG_KEY = 'ekb.qbank.wrong.v1';
const SEEN_KEY = 'ekb.qbank.seen.v1';
const MIGRATED_KEY = 'ekb.qbank.migrated.v2';
const SEEN_MAX = 120;
const TYPES = ['选择题', '填空题', '解答题', '证明题', '判断题'];
const BOOK_TONES = 6;

const NAME_TO_VOL = { '数学一': '1', '数学二': '2', '数学三': '3' };

function paperOf(vol) {
  const k = String(vol);
  return PAPERS.find((p) => p.k === k) || PAPERS[0];
}

function volOfPaper(name) {
  return NAME_TO_VOL[name] || '';
}

function rootOf(vol) {
  return paperOf(vol).root;
}

/** 某卷首页路径，用于跨分包跳转。 */
function homeOf(vol) {
  const p = paperOf(vol);
  return '/' + p.root + '/pages/home/home';
}

/** 某卷内页路径：/packageBankN/pages/<page>/<page> */
function pageOf(vol, page) {
  const p = paperOf(vol);
  return '/' + p.root + '/pages/' + page + '/' + page;
}

function readVol(storage, fallback) {
  const raw = String(storage.getStorageSync(VOL_KEY) || '');
  if (PAPERS.some((p) => p.k === raw)) return raw;
  return PAPERS.some((p) => p.k === fallback) ? fallback : '1';
}

function writeVol(storage, vol) {
  const k = String(vol);
  if (!PAPERS.some((p) => p.k === k)) return '';
  storage.setStorageSync(VOL_KEY, k);
  return k;
}

/* ---------------- 题库读取 ---------------- */

let flatCache = null;
let flatFor = null;
let mapCache = null;
let mapFor = null;

function sortNewest(a, b) {
  return b.year - a.year || a.no - b.no || a.id - b.id;
}

/**
 * 把所有章节/考点下的题拍平，并带上所属章节与考点。
 * 同一份 bank 只拍一次（require 缓存保证页面间是同一对象）。
 */
function flatten(bank) {
  if (flatFor === bank && flatCache) return flatCache;
  const out = [];
  for (const ch of bank.chapters) {
    for (const kp of ch.kps) {
      for (const yr of kp.years) {
        for (const q of yr.questions) {
          const opts = q.options && Object.keys(q.options).length ? q.options : null;
          const atoms = q.syllabusAtoms && q.syllabusAtoms.length ? q.syllabusAtoms : null;
          out.push({
            id: q.id,
            legacyId: q.legacyId || 0,
            year: q.year,
            no: q.no,
            type: q.type,
            srcPaper: q.srcPaper || '',
            score: q.score,
            stem: q.stem,
            options: opts,
            answer: q.answer,
            solution: q.solution,
            pending: !!q.pending,
            syllabusAtoms: atoms,
            chapterId: ch.chapterId,
            chapter: ch.chapter,
            subject: ch.subject,
            kpId: kp.kpId,
            kp: kp.kp,
          });
        }
      }
    }
  }
  flatFor = bank;
  flatCache = out;
  return out;
}

function stats(bank) {
  const list = flatten(bank);
  const byYear = {};
  let kps = 0;
  for (const ch of bank.chapters) {
    kps += ch.kps.length;
    for (const kp of ch.kps) {
      for (const yr of kp.years) {
        byYear[yr.year] = (byYear[yr.year] || 0) + yr.questions.length;
      }
    }
  }
  const meta = bank.meta || {};
  const from = Number(meta.from) || 1987;
  const to = Number(meta.to) || 2027;
  const years = [];
  for (let y = to; y >= from; y--) {
    years.push({ y: y, n: byYear[y] || 0, tone: (to - y) % BOOK_TONES });
  }
  const byType = {};
  for (const q of list) byType[q.type] = (byType[q.type] || 0) + 1;
  return {
    paper: bank.paper,
    from,
    to,
    span: to - from + 1,
    questions: list.length,
    chapters: bank.chapters.length,
    kps,
    byYear,
    years,
    byType,
    types: TYPES.filter((t) => byType[t]),
  };
}

function byYear(bank, year) {
  const y = Number(year);
  return flatten(bank).filter((q) => q.year === y).sort((a, b) => a.no - b.no || a.id - b.id);
}

function byKp(bank, chapId, kpId) {
  return flatten(bank)
    .filter((q) => q.chapterId === chapId && q.kpId === kpId)
    .sort(sortNewest);
}

/** 章节 → 考点目录（不含题目），用于浏览页。 */
function chapters(bank) {
  return bank.chapters.map((ch) => ({
    chapterId: ch.chapterId,
    subject: ch.subject,
    chapter: ch.chapter,
    questionCount: ch.questionCount,
    kps: ch.kps.map((kp) => ({
      kpId: kp.kpId,
      kp: kp.kp,
      questionCount: kp.questionCount,
    })),
  }));
}

/** 选择题选项按 A/B/C/D 转成数组，非选择题返回空数组。 */
function optionsOf(q) {
  if (!q || !q.options) return [];
  return Object.keys(q.options).map((k) => ({ k: k, v: String(q.options[k]) }));
}

/** 选择题答案对应的选项字母（用于高亮），非选择题返回空数组。 */
function answerKeys(q) {
  if (!q || q.type !== '选择题' || !q.options) return [];
  const m = String(q.answer || '').trim().match(/^([A-D])/);
  return m ? [m[1]] : [];
}

function pad2(n) {
  return n < 10 ? '0' + n : String(n);
}

/** 学习记录时间戳 → 可读时间，如「12月17日 09:05」。 */
function formatTime(ts) {
  const t = Number(ts);
  if (!t) return '';
  const d = new Date(t);
  if (isNaN(d.getTime())) return '';
  return (d.getMonth() + 1) + '月' + pad2(d.getDate()) + '日 ' + pad2(d.getHours()) + ':' + pad2(d.getMinutes());
}

function indexOf(bank) {
  if (mapFor === bank && mapCache) return mapCache;
  const map = {};
  for (const q of flatten(bank)) map[q.id] = q;
  mapFor = bank;
  mapCache = map;
  return map;
}

function findById(bank, id) {
  const n = Number(id);
  return indexOf(bank)[n] || null;
}

function optionText(options) {
  if (!options) return '';
  return Object.keys(options).map((k) => options[k]).join(' ');
}

/**
 * 搜索：题干 + 选项 + 考点名 + 年份/题号 + 题型。不搜解析（解析会拖进太多无关命中）。
 * 多个空格分隔的关键词要求全部命中。
 */
function search(bank, opts) {
  const o = opts || {};
  const kw = String(o.kw || '').trim().toLowerCase();
  const year = o.year ? Number(o.year) : 0;
  const type = o.type && o.type !== '全部' ? o.type : '';
  const words = kw ? kw.split(/\s+/).filter(Boolean) : [];
  const hit = flatten(bank).filter((q) => {
    if (year && q.year !== year) return false;
    if (type && q.type !== type) return false;
    if (!words.length) return true;
    const hay = [q.stem, optionText(q.options), q.kp, q.chapter, q.type, q.year, q.no]
      .join(' ')
      .toLowerCase();
    return words.every((w) => hay.indexOf(w) !== -1);
  });
  return hit.sort(sortNewest);
}

function randomQuestion(bank, excludeId) {
  const list = flatten(bank);
  if (!list.length) return null;
  let pool = list;
  if (excludeId !== undefined && list.length > 1) {
    pool = list.filter((q) => q.id !== Number(excludeId));
  }
  return pool[Math.floor(Math.random() * pool.length)];
}

/** 列表卡片用的题干摘要。 */
function snippet(text, max) {
  const s = String(text || '').replace(/\s+/g, ' ').trim();
  const n = max || 60;
  return s.length > n ? s.slice(0, n) + '…' : s;
}

/** 列表行（列表页与搜索页共用）。 */
function toRow(q, max) {
  return {
    id: q.id,
    year: q.year,
    no: q.no,
    type: q.type,
    srcPaper: q.srcPaper || '',
    score: q.score,
    snippet: snippet(q.stem, max || 60),
    chapter: q.chapter || '',
    kp: q.kp || '',
  };
}

/* ---------------- 本机记录（收藏 / 错题 / 学习记录） ---------------- */

function emptyMap() {
  return { '1': [], '2': [], '3': [] };
}

function cleanId(x) {
  if (x === null || x === undefined || x === '' || typeof x === 'boolean') return 0;
  const n = Number(x);
  if (!Number.isSafeInteger(n) || n <= 0) return 0;
  return n;
}

function cleanIds(arr) {
  if (!Array.isArray(arr)) return [];
  const seen = {};
  const out = [];
  for (const x of arr) {
    const n = cleanId(x);
    if (!n || seen[n]) continue;
    seen[n] = 1;
    out.push(n);
  }
  return out;
}

function readIdMap(storage, key) {
  const raw = storage.getStorageSync(key);
  const out = emptyMap();
  if (!raw || typeof raw !== 'object') return out;
  for (const p of PAPERS) out[p.k] = cleanIds(raw[p.k]);
  return out;
}

function idsOf(storage, key, vol) {
  return readIdMap(storage, key)[String(vol)] || [];
}

/** 收藏/错题共用的开关：返回新 map，不改旧对象；写盘后返回 { on, ids }。 */
function toggleId(storage, key, vol, id) {
  const k = String(vol);
  const qid = cleanId(id);
  if (!PAPERS.some((p) => p.k === k) || !qid) {
    return { on: false, ids: idsOf(storage, key, k) };
  }
  const map = readIdMap(storage, key);
  const list = map[k];
  const on = list.indexOf(qid) === -1;
  const next = on ? [qid].concat(list) : list.filter((x) => x !== qid);
  const nextMap = Object.assign({}, map, { [k]: next });
  storage.setStorageSync(key, nextMap);
  return { on, ids: next, map: nextMap };
}

function toggleFav(storage, vol, id) {
  return toggleId(storage, FAV_KEY, vol, id);
}

function toggleWrong(storage, vol, id) {
  return toggleId(storage, WRONG_KEY, vol, id);
}

function isFav(storage, vol, id) {
  return idsOf(storage, FAV_KEY, vol).indexOf(Number(id)) !== -1;
}

function isWrong(storage, vol, id) {
  return idsOf(storage, WRONG_KEY, vol).indexOf(Number(id)) !== -1;
}

function readSeenMap(storage) {
  const raw = storage.getStorageSync(SEEN_KEY);
  const out = emptyMap();
  if (!raw || typeof raw !== 'object') return out;
  for (const p of PAPERS) {
    const list = Array.isArray(raw[p.k]) ? raw[p.k] : [];
    const seen = {};
    out[p.k] = [];
    for (const item of list) {
      if (!item || typeof item !== 'object') continue;
      const n = cleanId(item.id);
      if (!n || seen[n]) continue;
      seen[n] = 1;
      const ts = Number(item.ts);
      out[p.k].push({ id: n, ts: Number.isFinite(ts) && ts > 0 ? ts : 0 });
    }
  }
  return out;
}

function seenOf(storage, vol) {
  return readSeenMap(storage)[String(vol)] || [];
}

/** 记一次「看过这道题」：放最前、去重、截断上限。 */
function recordSeen(storage, vol, id, now) {
  const k = String(vol);
  const qid = cleanId(id);
  if (!PAPERS.some((p) => p.k === k) || !qid) return [];
  const map = readSeenMap(storage);
  const ts = Number(now);
  const next = [{ id: qid, ts: Number.isFinite(ts) && ts > 0 ? ts : Date.now() }]
    .concat(map[k].filter((x) => x.id !== qid))
    .slice(0, SEEN_MAX);
  storage.setStorageSync(SEEN_KEY, Object.assign({}, map, { [k]: next }));
  return next;
}

function resolveIds(bank, ids) {
  const out = [];
  for (const id of ids || []) {
    const q = findById(bank, id);
    if (q) out.push(q);
  }
  return out;
}

/* ---------------- 旧题号 → 新题号 一次性迁移 ----------------
 * 题库主数据切到新 JSON 库后，题目 id 全换了；每道题带 legacyId = 旧题库 id。
 * 用户本机按旧 id 存的收藏 / 错题 / 学习记录在首次打开该卷题库时换算成新 id，
 * 换算完写 ekb.qbank.migrated.v2 标记，之后不再重复（幂等）。
 */

const legacyMapCache = new Map();

/** 旧 id → 新 id（只取带 legacyId 的题；同一卷内旧 id 唯一）。 */
function legacyMap(bank) {
  if (legacyMapCache.has(bank)) return legacyMapCache.get(bank);
  const map = {};
  for (const q of flatten(bank)) {
    if (q.legacyId && !map[q.legacyId]) map[q.legacyId] = q.id;
  }
  legacyMapCache.set(bank, map);
  return map;
}

/** 把列表里的旧 id 换成新 id：查不到的丢掉、重复的合并、顺序不变。 */
function remapLegacyIds(ids, map) {
  const seen = {};
  const out = [];
  for (const id of ids) {
    const nid = map[id] || 0;
    if (!nid || seen[nid]) continue;
    seen[nid] = 1;
    out.push(nid);
  }
  return out;
}

/**
 * 迁移本机记录（按卷）。返回 { migrated, changed }：
 *   migrated 本次是否执行了迁移；changed 有改动的键数量。
 * 旧 id 换算不到新题的条目直接丢弃（防止残留脏 id 指到无关的新题）。
 */
function migrateLegacy(storage, bank, vol) {
  const k = String(vol);
  if (!PAPERS.some((p) => p.k === k)) return { migrated: false, changed: 0 };
  const flagsRaw = storage.getStorageSync(MIGRATED_KEY);
  const flags = flagsRaw && typeof flagsRaw === 'object' ? flagsRaw : {};
  if (flags[k]) return { migrated: false, changed: 0 };

  const map = legacyMap(bank);
  let changed = 0;
  for (const key of [FAV_KEY, WRONG_KEY]) {
    const raw = storage.getStorageSync(key);
    if (!raw || typeof raw !== 'object') continue;
    const before = cleanIds(raw[k]);
    const after = remapLegacyIds(before, map);
    if (after.join() !== before.join()) changed += 1;
    storage.setStorageSync(key, Object.assign({}, raw, { [k]: after }));
  }
  const rawSeen = storage.getStorageSync(SEEN_KEY);
  if (rawSeen && typeof rawSeen === 'object') {
    const before = Array.isArray(rawSeen[k]) ? rawSeen[k] : [];
    const seen = {};
    const after = [];
    for (const item of before) {
      if (!item || typeof item !== 'object') continue;
      const nid = map[cleanId(item.id)] || 0;
      if (!nid || seen[nid]) continue;
      seen[nid] = 1;
      const ts = Number(item.ts);
      after.push({ id: nid, ts: Number.isFinite(ts) && ts > 0 ? ts : 0 });
    }
    if (after.length !== before.length || after.some((x, i) => !before[i] || x.id !== before[i].id)) changed += 1;
    storage.setStorageSync(SEEN_KEY, Object.assign({}, rawSeen, { [k]: after }));
  }
  flags[k] = true;
  storage.setStorageSync(MIGRATED_KEY, flags);
  return { migrated: true, changed };
}

function resolveSeen(bank, list) {
  const out = [];
  for (const item of list || []) {
    const q = findById(bank, item.id);
    if (q) out.push(Object.assign({}, q, { seenAt: item.ts }));
  }
  return out;
}

/**
 * 按列表来源取题：year（某年整卷）/ kp（某考点）/ fav / wrong / seen。
 * 不修改存储；未知来源返回空数组。
 */
function listFor(bank, storage, vol, ctx) {
  const c = ctx || {};
  const mode = c.mode || 'year';
  if (mode === 'year') return byYear(bank, c.year);
  if (mode === 'kp') return byKp(bank, c.chap, c.kp);
  if (mode === 'fav') return resolveIds(bank, idsOf(storage, FAV_KEY, vol));
  if (mode === 'wrong') return resolveIds(bank, idsOf(storage, WRONG_KEY, vol));
  if (mode === 'seen') return resolveSeen(bank, seenOf(storage, vol));
  return [];
}

module.exports = {
  PAPERS,
  VOL_KEY,
  FAV_KEY,
  WRONG_KEY,
  SEEN_KEY,
  MIGRATED_KEY,
  SEEN_MAX,
  TYPES,
  BOOK_TONES,
  paperOf,
  volOfPaper,
  rootOf,
  homeOf,
  pageOf,
  readVol,
  writeVol,
  flatten,
  stats,
  byYear,
  byKp,
  chapters,
  optionsOf,
  answerKeys,
  formatTime,
  findById,
  search,
  randomQuestion,
  snippet,
  toRow,
  idsOf,
  toggleFav,
  toggleWrong,
  isFav,
  isWrong,
  seenOf,
  recordSeen,
  resolveIds,
  resolveSeen,
  listFor,
  legacyMap,
  migrateLegacy,
};
